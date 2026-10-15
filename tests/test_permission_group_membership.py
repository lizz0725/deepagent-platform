"""Regression tests for separating group grants from user membership."""

from __future__ import annotations

import asyncio
import unittest
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock
from uuid import uuid4

from deepagent_app.platform_repository import PlatformRepository


class _Result:
    def __init__(self, one=None, many=()):
        self.one = one
        self.many = list(many)

    async def fetchone(self):
        return self.one

    async def fetchall(self):
        return self.many


class _Connection:
    def __init__(self, *, user_exists=True, group_rows=(), skill_rows=(), mcp_rows=(),
                 current_department=None, enabled_department=True, enabled_roles=(), current_roles=()):
        self.user_exists = user_exists
        self.group_rows = list(group_rows)
        self.skill_rows = list(skill_rows)
        self.mcp_rows = list(mcp_rows)
        self.current_department = current_department
        self.enabled_department = enabled_department
        self.enabled_roles = list(enabled_roles)
        self.current_roles = list(current_roles)
        self.statements = []
        self.committed = False

    async def execute(self, query, params=()):
        normalized = " ".join(query.split())
        self.statements.append((normalized, params))
        if normalized == "SELECT 1 FROM permission_groups WHERE id=%s":
            return _Result((1,))
        if normalized == "SELECT group_type FROM permission_groups WHERE id=%s FOR UPDATE":
            return _Result(("capability",))
        if normalized == "SELECT 1 FROM app_users WHERE id=%s":
            return _Result((1,) if self.user_exists else None)
        if normalized == "SELECT department_id FROM app_users WHERE id=%s":
            return _Result((self.current_department,) if self.user_exists else None)
        if normalized == "SELECT 1 FROM platform_departments WHERE id=%s AND enabled=true":
            return _Result((1,) if self.enabled_department else None)
        if normalized == "SELECT id FROM platform_roles WHERE id=ANY(%s) AND enabled=true":
            return _Result(many=self.enabled_roles)
        if normalized == "SELECT role_id FROM app_user_roles WHERE user_id=%s":
            return _Result(many=self.current_roles)
        if normalized == "SELECT id FROM permission_groups WHERE id = ANY(%s)":
            return _Result(many=self.group_rows)
        if normalized.startswith("SELECT DISTINCT gs.skill_id"):
            return _Result(many=self.skill_rows)
        if normalized.startswith("SELECT DISTINCT mt.mcp_id"):
            return _Result(many=self.mcp_rows)
        return _Result()

    async def commit(self):
        self.committed = True


class _Pool:
    def __init__(self, connection):
        self.conn = connection

    @asynccontextmanager
    async def connection(self):
        yield self.conn


class PermissionGroupMembershipTests(unittest.TestCase):
    def run_async(self, coroutine):
        return asyncio.run(coroutine)

    def repository(self, connection):
        repository = PlatformRepository.__new__(PlatformRepository)
        repository.pool = _Pool(connection)
        return repository

    def test_saving_group_without_user_ids_preserves_memberships(self):
        group_id = uuid4()
        connection = _Connection()
        repository = self.repository(connection)
        repository.list_permission_groups = AsyncMock(return_value=[{"id": str(group_id)}])

        result = self.run_async(repository.save_permission_group(
            {"name": "Reviewers", "description": "", "enabled": True,
             "skill_ids": [], "mcp_tools": [], "builtin_tools": []},
            str(group_id),
        ))

        self.assertEqual(result["id"], str(group_id))
        self.assertFalse(any(query.startswith("DELETE FROM user_permission_groups") for query, _ in connection.statements))
        self.assertTrue(connection.committed)

    def test_user_group_assignment_deduplicates_and_replaces_membership(self):
        user_id = uuid4()
        group_id = uuid4()
        connection = _Connection(group_rows=[(group_id,)])

        result = self.run_async(self.repository(connection).set_user_permission_groups(
            str(user_id), [str(group_id), str(group_id)]
        ))

        self.assertEqual(result, [str(group_id)])
        self.assertIn(("DELETE FROM user_permission_groups WHERE user_id=%s", (user_id,)), connection.statements)
        inserts = [entry for entry in connection.statements if entry[0].startswith("INSERT INTO user_permission_groups")]
        self.assertEqual(len(inserts), 1)
        self.assertTrue(connection.committed)

    def test_user_group_assignment_rejects_missing_group_without_deleting_memberships(self):
        user_id = uuid4()
        group_id = uuid4()
        connection = _Connection(group_rows=[])

        with self.assertRaisesRegex(KeyError, "权限组不存在"):
            self.run_async(self.repository(connection).set_user_permission_groups(
                str(user_id), [str(group_id)]
            ))

        self.assertFalse(any(query.startswith("DELETE FROM user_permission_groups") for query, _ in connection.statements))
        self.assertFalse(connection.committed)

    def test_effective_permissions_unions_and_deduplicates_all_grant_sources(self):
        skill_id, mcp_id = uuid4(), uuid4()
        connection = _Connection(
            skill_rows=[(skill_id,), (skill_id,)],
            mcp_rows=[(mcp_id, "search"), (mcp_id, "search")],
        )

        result = self.run_async(self.repository(connection).effective_permissions(str(uuid4())))

        self.assertEqual(result, {
            "skill_ids": {str(skill_id)},
            "mcp_tools": {(str(mcp_id), "search")},
        })
        queries = [query for query, _ in connection.statements]
        self.assertEqual(len(queries), 2)
        for query in queries:
            self.assertIn("FROM user_permission_groups", query)
            self.assertIn("FROM department_permission_groups", query)
            self.assertIn("FROM role_permission_groups", query)
            self.assertIn("platform_departments d ON d.id=dpg.department_id AND d.enabled=true", query)
            self.assertIn("platform_roles r ON r.id=rpg.role_id AND r.enabled=true", query)

    def test_agent_access_uses_public_policy_or_enabled_group_union(self):
        class AccessConnection(_Connection):
            async def execute(self, query, params=()):
                normalized = " ".join(query.split())
                self.statements.append((normalized, params))
                return _Result((True,))

        connection = AccessConnection()
        repository = self.repository(connection)
        allowed = self.run_async(repository.can_access_agent(str(uuid4()), str(uuid4())))

        self.assertTrue(allowed)
        query = connection.statements[0][0]
        self.assertIn("a.access_mode='public'", query)
        self.assertIn("g.enabled=true AND g.group_type='agent_access'", query)
        self.assertIn("FROM user_permission_groups", query)
        self.assertIn("FROM department_permission_groups", query)
        self.assertIn("FROM role_permission_groups", query)

    def test_user_organization_saves_one_department_and_deduplicated_roles(self):
        user_id, department_id, role_id = uuid4(), uuid4(), uuid4()
        connection = _Connection(enabled_roles=[(role_id,)])

        result = self.run_async(self.repository(connection).set_user_organization(
            str(user_id), str(department_id), [str(role_id), str(role_id)]
        ))

        self.assertEqual(result, {
            "user_id": str(user_id), "department_id": str(department_id),
            "role_ids": [str(role_id)],
        })
        self.assertIn(("UPDATE app_users SET department_id=%s WHERE id=%s", (department_id, user_id)), connection.statements)
        self.assertEqual(sum(query.startswith("INSERT INTO app_user_roles") for query, _ in connection.statements), 1)
        self.assertTrue(connection.committed)


if __name__ == "__main__":
    unittest.main()
