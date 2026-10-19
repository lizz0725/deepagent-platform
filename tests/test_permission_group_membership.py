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
                 current_department=None, enabled_department=True, enabled_roles=(), current_roles=(),
                 agent_group_exists=False, existing_group_type="capability", published_agents=()):
        self.user_exists = user_exists
        self.group_rows = list(group_rows)
        self.skill_rows = list(skill_rows)
        self.mcp_rows = list(mcp_rows)
        self.current_department = current_department
        self.enabled_department = enabled_department
        self.enabled_roles = list(enabled_roles)
        self.current_roles = list(current_roles)
        self.agent_group_exists = agent_group_exists
        self.existing_group_type = existing_group_type
        self.published_agents = list(published_agents)
        self.statements = []
        self.committed = False

    async def execute(self, query, params=()):
        normalized = " ".join(query.split())
        self.statements.append((normalized, params))
        if normalized == "SELECT 1 FROM permission_groups WHERE id=%s":
            return _Result((1,))
        if normalized == "SELECT group_type FROM permission_groups WHERE id=%s FOR UPDATE":
            return _Result((self.existing_group_type,))
        if normalized == "SELECT version FROM platform_agents WHERE id = %s FOR UPDATE":
            return _Result((3,))
        if normalized == "SELECT 1 FROM agent_access_groups WHERE agent_id=%s LIMIT 1":
            return _Result((1,) if self.agent_group_exists else None)
        if normalized == "SELECT id FROM platform_agents WHERE id=ANY(%s) AND status='published'":
            return _Result(many=self.published_agents)
        if normalized == "SELECT id FROM permission_groups WHERE id=%s AND group_type='agent_access'":
            return _Result((1,) if self.existing_group_type == "agent_access" else None)
        if normalized in {"SELECT 1 FROM platform_roles WHERE id=%s FOR UPDATE", "SELECT 1 FROM platform_departments WHERE id=%s FOR UPDATE"}:
            return _Result((1,) if self.user_exists else None)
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
        if normalized in {"SELECT id FROM permission_groups WHERE id = ANY(%s)", "SELECT id FROM permission_groups WHERE id=ANY(%s)"}:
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

    def test_organization_assignment_only_replaces_links_and_deduplicates(self):
        for kind, table, column in (("roles", "role_permission_groups", "role_id"),
                                    ("departments", "department_permission_groups", "department_id")):
            with self.subTest(kind=kind):
                subject, group = uuid4(), uuid4()
                connection = _Connection(group_rows=[(group,)])
                result = self.run_async(self.repository(connection).set_organization_permission_groups(
                    kind, str(subject), [str(group), str(group)]
                ))
                self.assertEqual(result, [str(group)])
                writes = [query for query, _ in connection.statements if query.startswith(("DELETE", "INSERT", "UPDATE"))]
                self.assertEqual(writes, [f"DELETE FROM {table} WHERE {column}=%s",
                                          f"INSERT INTO {table}({column},group_id) VALUES (%s,%s)"])
                self.assertTrue(connection.committed)

    def test_organization_assignment_can_remove_all_links(self):
        connection = _Connection()
        result = self.run_async(self.repository(connection).set_organization_permission_groups(
            "departments", str(uuid4()), []
        ))
        self.assertEqual(result, [])
        self.assertTrue(connection.committed)
        self.assertFalse(any(query.startswith("INSERT") for query, _ in connection.statements))

    def test_organization_assignment_validates_before_deleting_links(self):
        for kind in ("roles", "departments"):
            for exists in (True, False):
                with self.subTest(kind=kind, exists=exists):
                    connection = _Connection(user_exists=exists)
                    with self.assertRaises(KeyError):
                        self.run_async(self.repository(connection).set_organization_permission_groups(
                            kind, str(uuid4()), [str(uuid4())]
                        ))
                    self.assertFalse(connection.committed)
                    self.assertFalse(any(query.startswith("DELETE") for query, _ in connection.statements))

    def test_resource_save_preserves_all_assignment_sources(self):
        group_id = uuid4()
        connection = _Connection()
        repository = self.repository(connection)
        repository.list_permission_groups = AsyncMock(return_value=[{"id": str(group_id)}])
        self.run_async(repository.save_permission_group({"name": "Resources", "skill_ids": [], "mcp_tools": []}, str(group_id)))
        self.assertFalse(any(query.startswith("DELETE FROM " + table) for query, _ in connection.statements
                             for table in ("user_permission_groups", "role_permission_groups", "department_permission_groups")))
        self.assertTrue(connection.committed)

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

    def test_agent_save_preserves_group_relationships(self):
        class Config:
            name, icon, description = "Agent", "✦", "desc"
            model_id = str(uuid4())

            @staticmethod
            def model_dump(mode="json"):
                return {}

        class Request:
            access_mode = "restricted"
            expected_version = 3

            @staticmethod
            def to_config(agent_id):
                return Config()

        agent_id = uuid4()
        connection = _Connection()
        repository = self.repository(connection)
        repository.get_agent = AsyncMock(return_value={"id": str(agent_id)})

        result = self.run_async(repository.save_agent(Request(), str(agent_id)))

        self.assertEqual(result["id"], str(agent_id))
        queries = [query for query, _ in connection.statements]
        self.assertFalse(any(query.startswith("DELETE FROM agent_access_groups") for query in queries))
        self.assertFalse(any(query.startswith("INSERT INTO agent_access_groups") for query in queries))
        self.assertTrue(connection.committed)

    def test_agent_with_access_group_cannot_be_made_public_from_agent_editor(self):
        class Request:
            access_mode = "public"
            expected_version = 3

            @staticmethod
            def to_config(agent_id):
                raise AssertionError("policy validation should happen before config serialization")

        # Save-agent normally serializes first; provide a minimal config object.
        class Config:
            name, icon, description = "Agent", "✦", "desc"
            model_id = str(uuid4())

            @staticmethod
            def model_dump(mode="json"):
                return {}

        Request.to_config = staticmethod(lambda agent_id: Config())
        connection = _Connection(agent_group_exists=True)
        with self.assertRaisesRegex(ValueError, "先在智能体访问权限组中移除"):
            self.run_async(self.repository(connection).save_agent(Request(), str(uuid4())))
        self.assertFalse(connection.committed)
        self.assertFalse(any(query.startswith("UPDATE platform_agents SET name") for query, _ in connection.statements))

    def test_linking_agent_in_access_group_restricts_its_visibility(self):
        group_id, agent_id = uuid4(), uuid4()
        connection = _Connection(
            existing_group_type="agent_access",
            published_agents=[(agent_id,)],
        )
        repository = self.repository(connection)
        repository.list_permission_groups = AsyncMock(return_value=[{"id": str(group_id)}])

        self.run_async(repository.save_permission_group({
            "name": "Private agents", "group_type": "agent_access", "agent_ids": [str(agent_id)],
            "skill_ids": [], "mcp_tools": [], "enabled": True,
        }, str(group_id)))

        self.assertIn(("UPDATE platform_agents SET access_mode='restricted' WHERE id=ANY(%s)", ([agent_id],)), connection.statements)
        self.assertTrue(connection.committed)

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
