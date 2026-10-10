import asyncio
import json
import unittest
from contextlib import asynccontextmanager

from deepagent_app.platform_repository import PlatformRepository


class _Result:
    def __init__(self, one=None):
        self.one = one

    async def fetchone(self):
        return self.one


class _Connection:
    def __init__(self, row):
        self.row = row
        self.statements = []
        self.committed = False

    async def execute(self, query, params=()):
        normalized = " ".join(query.split())
        self.statements.append((normalized, params))
        if normalized.startswith("SELECT version, name, icon, description, model_id, config"):
            return _Result(self.row)
        return _Result()

    async def commit(self):
        self.committed = True


class _Pool:
    def __init__(self, connection):
        self.conn = connection

    @asynccontextmanager
    async def connection(self):
        yield self.conn


class AgentPublishTests(unittest.TestCase):
    def test_publish_serializes_jsonb_config_from_database_row(self):
        config = {"system_prompt": "hello", "summary": {"enabled": True}}
        connection = _Connection((4, "Agent", "✦", "Description", "model-id", config))
        repository = PlatformRepository.__new__(PlatformRepository)
        repository.pool = _Pool(connection)

        async def get_agent(agent_id):
            return {"id": agent_id, "version": 5, "status": "published"}

        repository.get_agent = get_agent
        result = asyncio.run(repository.publish_agent("agent-id", expected_version=4))

        version_insert = next(
            params for query, params in connection.statements
            if query.startswith("INSERT INTO platform_agent_versions")
        )
        self.assertEqual(json.loads(version_insert[6]), config)
        self.assertEqual(result["status"], "published")
        self.assertTrue(connection.committed)


if __name__ == "__main__":
    unittest.main()
