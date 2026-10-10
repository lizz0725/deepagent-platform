import asyncio
import unittest
from contextlib import asynccontextmanager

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
    def __init__(self, *, current=6, has_version=True, conversation_count=2):
        self.current = current
        self.has_version = has_version
        self.conversation_count = conversation_count
        self.statements = []
        self.committed = False

    async def execute(self, query, params=()):
        normalized = " ".join(query.split())
        self.statements.append((normalized, params))
        if normalized.startswith("SELECT version FROM platform_agents"):
            return _Result((self.current,))
        if normalized.startswith("SELECT version FROM platform_agent_versions"):
            return _Result((params[1],) if self.has_version else None)
        if normalized.startswith("SELECT COUNT(*) FROM app_conversations"):
            return _Result((self.conversation_count,))
        if normalized.startswith("SELECT versions.version, versions.name"):
            return _Result(many=[(6, "Agent", "published", None, None, 0, True)])
        return _Result()

    async def commit(self):
        self.committed = True


class _Pool:
    def __init__(self, connection):
        self.conn = connection

    @asynccontextmanager
    async def connection(self):
        yield self.conn


class AgentVersionCleanupTests(unittest.TestCase):
    def run_async(self, coroutine):
        return asyncio.run(coroutine)

    def repository(self, connection):
        repository = PlatformRepository.__new__(PlatformRepository)
        repository.pool = _Pool(connection)
        return repository

    def test_cleanup_migrates_bindings_and_keeps_conversation_data(self):
        connection = _Connection()

        result = self.run_async(self.repository(connection).clean_agent_version("agent-id", 2))

        self.assertEqual(result["migrated_conversations"], 2)
        self.assertEqual(result["target_version"], 6)
        updates = [query for query, _ in connection.statements if query.startswith("UPDATE app_conversations")]
        deletes = [query for query, _ in connection.statements if query.startswith("DELETE FROM platform_agent_versions")]
        self.assertEqual(len(updates), 1)
        self.assertEqual(len(deletes), 1)
        self.assertTrue(connection.committed)

    def test_current_version_cannot_be_cleaned(self):
        connection = _Connection()

        with self.assertRaisesRegex(ValueError, "当前版本"):
            self.run_async(self.repository(connection).clean_agent_version("agent-id", 6))

        self.assertFalse(connection.committed)
        self.assertFalse(any(query.startswith("DELETE FROM") for query, _ in connection.statements))

    def test_missing_version_is_not_found(self):
        connection = _Connection(has_version=False)

        with self.assertRaisesRegex(KeyError, "版本不存在"):
            self.run_async(self.repository(connection).clean_agent_version("agent-id", 2))

        self.assertFalse(connection.committed)

    def test_version_list_includes_conversation_counts_and_current_marker(self):
        connection = _Connection()

        items = self.run_async(self.repository(connection).list_agent_versions("agent-id"))

        self.assertEqual(items[0]["version"], 6)
        self.assertTrue(items[0]["current"])
        self.assertEqual(items[0]["conversation_count"], 0)


if __name__ == "__main__":
    unittest.main()
