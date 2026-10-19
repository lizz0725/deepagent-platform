"""Security checks for permission-group capability enforcement."""

from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

from langchain_core.messages import ToolMessage

from deepagent_app.agent_runtime import CapabilityAuthorizationMiddleware
from deepagent_app.agent_runtime import AgentRuntimeManager
from deepagent_app.agent_runtime import _mcp_capability_notice


class Request:
    def __init__(self, tools):
        self.tools = tools

    def override(self, **changes):
        return Request(changes.get("tools", self.tools))


class PermissionMiddlewareTests(unittest.TestCase):
    def test_only_authorized_tools_are_offered_to_the_model(self):
        middleware = CapabilityAuthorizationMiddleware({"read_file"})
        offered = []
        request = Request([
            SimpleNamespace(name="read_file"),
            SimpleNamespace(name="write_file"),
        ])

        middleware.wrap_model_call(
            request,
            lambda filtered: offered.extend(tool.name for tool in filtered.tools) or "ok",
        )

        self.assertEqual(offered, ["read_file"])

    def test_model_request_with_no_tools_is_safe(self):
        middleware = CapabilityAuthorizationMiddleware(set())

        result = middleware.wrap_model_call(Request(None), lambda filtered: filtered.tools)

        self.assertEqual(result, [])

    def test_direct_unauthorized_call_is_rejected(self):
        middleware = CapabilityAuthorizationMiddleware({"read_file"})
        request = SimpleNamespace(tool_call={"name": "write_file", "id": "call-1"})
        invoked = False

        def handler(_request):
            nonlocal invoked
            invoked = True
            return "executed"

        result = middleware.wrap_tool_call(request, handler)

        self.assertIsInstance(result, ToolMessage)
        self.assertEqual(result.status, "error")
        self.assertEqual(result.tool_call_id, "call-1")
        self.assertFalse(invoked)

    def test_authorized_direct_call_reaches_handler(self):
        middleware = CapabilityAuthorizationMiddleware({"read_file"})
        request = SimpleNamespace(tool_call={"name": "read_file", "id": "call-2"})

        result = middleware.wrap_tool_call(request, lambda _request: "executed")

        self.assertEqual(result, "executed")


class RuntimeCapabilityNoticeTests(unittest.TestCase):
    def test_notice_uses_only_tools_attached_to_this_runtime(self):
        notice = _mcp_capability_notice([SimpleNamespace(name="bing_search")])

        self.assertIn("当前会话已装载并授权", notice)
        self.assertIn("bing_search", notice)
        self.assertIn(".mcp.json", notice)

    def test_notice_does_not_claim_mcp_when_no_tools_are_attached(self):
        notice = _mcp_capability_notice([])

        self.assertIn("未装载 MCP 工具", notice)
        self.assertNotIn("bing_search", notice)


class AgentAccessPolicyTests(unittest.IsolatedAsyncioTestCase):
    async def test_runtime_denies_restricted_agent_before_building_or_returning_cached_handle(self):
        manager = object.__new__(AgentRuntimeManager)
        manager.repository = SimpleNamespace(
            get_agent=AsyncMock(return_value={"id": "agent-1", "version": 2}),
            can_access_agent=AsyncMock(return_value=False),
        )
        manager._cache = {"user-1:agent-1:v2": object()}

        with self.assertRaisesRegex(PermissionError, "没有使用此智能体的权限"):
            await manager.get("agent-1", user_id="user-1")

        manager.repository.can_access_agent.assert_awaited_once_with("user-1", "agent-1")


if __name__ == "__main__":
    unittest.main()
