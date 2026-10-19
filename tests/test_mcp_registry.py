"""MCP discovery metadata must not prevent tools from reaching an agent."""

import unittest
from types import SimpleNamespace
from unittest.mock import patch

from deepagent_app.mcp_registry import discover_many, mcp_target


class FakeAdapter:
    def __init__(self, _target):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def list_tools(self):
        return [SimpleNamespace(name="bing_search"), SimpleNamespace(name="crawl_webpage")]


class McpRegistryTests(unittest.IsolatedAsyncioTestCase):
    async def test_discovered_metadata_does_not_disable_an_authorized_tool(self):
        record = {
            "id": "mcp-1", "name": "search", "transport": "http",
            "endpoint": "https://example.com/mcp",
            "tools": {
                "bing_search": {"name": "bing_search", "description": "Search", "schema": {}},
                "crawl_webpage": {"name": "crawl_webpage", "description": "Crawl", "schema": {}},
            },
        }

        # The stored tool descriptions are valid connection data on repeat discovery.
        self.assertEqual(mcp_target(record)["mcpServers"]["search"]["url"], record["endpoint"])
        with patch("deepagent_app.mcp_registry.MCPAdapter", FakeAdapter):
            tools, health = await discover_many(
                [record], allowed_tools={"mcp-1": {"bing_search"}}
            )

        self.assertEqual([tool.name for tool in tools], ["bing_search"])
        self.assertEqual(health["mcp-1"], {"ok": True, "count": 1})

    async def test_legacy_false_switch_still_disables_a_tool(self):
        record = {
            "id": "mcp-1", "name": "search", "transport": "http",
            "endpoint": "https://example.com/mcp",
            "tools": {"bing_search": False, "crawl_webpage": True},
        }

        with patch("deepagent_app.mcp_registry.MCPAdapter", FakeAdapter):
            tools, health = await discover_many([record])

        self.assertEqual([tool.name for tool in tools], ["crawl_webpage"])
        self.assertEqual(health["mcp-1"], {"ok": True, "count": 1})


if __name__ == "__main__":
    unittest.main()
