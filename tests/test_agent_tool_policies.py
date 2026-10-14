"""Built-in tool grants belong to Agent configuration, not user groups."""

from __future__ import annotations

import unittest

from deepagent_app.platform_config import AgentConfig, default_agent_tool_policies


class AgentToolPolicyTests(unittest.TestCase):
    def test_defaults_cover_builtin_tools_with_safe_write_modes(self):
        defaults = default_agent_tool_policies()

        self.assertEqual(defaults["ls"]["mode"], "auto")
        self.assertEqual(defaults["grep"]["mode"], "auto")
        self.assertEqual(defaults["write_file"]["mode"], "approval")
        self.assertEqual(defaults["delete"]["mode"], "approval")
        self.assertEqual(defaults["execute"]["mode"], "disabled")

    def test_partial_legacy_policy_is_completed_by_agent_defaults(self):
        config = AgentConfig(
            name="Agent",
            system_prompt="",
            model_id="model",
            tool_policies={"ls": {"mode": "disabled"}, "write_file": {"mode": "auto"}},
        )

        self.assertEqual(config.tool_policies["ls"].mode, "disabled")
        self.assertEqual(config.tool_policies["write_file"].mode, "auto")
        self.assertEqual(config.tool_policies["grep"].mode, "auto")
        self.assertEqual(config.tool_policies["execute"].mode, "disabled")


if __name__ == "__main__":
    unittest.main()
