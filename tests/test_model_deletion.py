import asyncio
import unittest
from contextlib import asynccontextmanager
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
    def __init__(self, *, exists=True, current=(), versions=()):
        self.exists = exists
        self.current = current
        self.versions = versions
        self.statements = []
        self.committed = False

    async def execute(self, query, params=()):
        normalized = " ".join(query.split())
        self.statements.append((normalized, params))
        if normalized.startswith("SELECT id FROM platform_models"):
            return _Result((params[0],) if self.exists else None)
        if normalized.startswith("SELECT name FROM platform_agents"):
            return _Result(many=[(name,) for name in self.current])
        if normalized.startswith("SELECT name, version FROM platform_agent_versions"):
            return _Result(many=self.versions)
        return _Result()

    async def commit(self):
        self.committed = True


class _Pool:
    def __init__(self, connection):
        self.conn = connection

    @asynccontextmanager
    async def connection(self):
        yield self.conn


class DeleteModelTests(unittest.TestCase):
    def run_async(self, coroutine):
        return asyncio.run(coroutine)

    def repository(self, connection):
        repository = PlatformRepository.__new__(PlatformRepository)
        repository.pool = _Pool(connection)
        return repository

    def test_deletes_only_when_unreferenced(self):
        connection = _Connection()
        model_id = str(uuid4())

        self.run_async(self.repository(connection).delete_model(model_id))

        self.assertTrue(connection.committed)
        self.assertTrue(any(query.startswith("DELETE FROM platform_models") for query, _ in connection.statements))

    def test_blocks_deletion_when_current_or_historical_agent_references_exist(self):
        connection = _Connection(current=("开发协作助手",), versions=(("开发协作助手", 2),))

        with self.assertRaisesRegex(ValueError, "当前智能体.*历史版本"):
            self.run_async(self.repository(connection).delete_model(str(uuid4())))

        self.assertFalse(connection.committed)
        self.assertFalse(any(query.startswith("DELETE FROM platform_models") for query, _ in connection.statements))

    def test_missing_model_returns_not_found_signal(self):
        connection = _Connection(exists=False)

        with self.assertRaisesRegex(KeyError, "模型不存在"):
            self.run_async(self.repository(connection).delete_model(str(uuid4())))


if __name__ == "__main__":
    unittest.main()
