import os
import sys
import unittest
from uuid import uuid4


# Importing the web module constructs the model object at import time. Tests
# exercise only pure event translation, so a placeholder key is sufficient.
os.environ.setdefault("DEEPSEEK_API_KEY", "test-key")
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from deepagent_app.web import _agent_error_payload, _conversation_history_messages, _json_safe, _tool_ui_event  # noqa: E402
from deepagent_app.platform_repository import PlatformRepository, _decode  # noqa: E402


class FakeMessage:
    def __init__(self, type_, content="", **kwargs):
        self.type = type_
        self.content = content
        for key, value in kwargs.items():
            setattr(self, key, value)


class FakeResult:
    def __init__(self, rows):
        self.rows = rows

    async def fetchall(self):
        return self.rows


class FakeMigrationConnection:
    def __init__(self, *, agent_id, model_id, initial_skill_ids, status="published"):
        self.agent_id = agent_id
        self.model_id = model_id
        self.version = 3
        self.name = "开发协作助手"
        self.icon = "✦"
        self.description = "default"
        self.status = status
        self.config = {"skill_ids": list(initial_skill_ids), "other": "kept"}
        self.updates = []
        self.version_rows = []

    async def execute(self, query, params=None):
        if "SELECT id, version, name, icon, description, model_id, config, status" in query:
            return FakeResult([(
                self.agent_id,
                self.version,
                self.name,
                self.icon,
                self.description,
                self.model_id,
                dict(self.config),
                self.status,
            )])
        if "UPDATE platform_agents" in query:
            config_json, next_version, agent_id = params
            self.config = _decode(config_json)
            self.version = next_version
            self.updates.append((agent_id, next_version, self.config))
            return FakeResult([])
        if "INSERT INTO platform_agent_versions" in query:
            self.version_rows.append(params)
            return FakeResult([])
        raise AssertionError(f"unexpected query: {query}")


class UiProtocolTests(unittest.TestCase):
    def test_explicit_agent_component_wins(self):
        event = _tool_ui_event(
            "render_ui",
            {},
            {"ui": {"component": "progress", "props": {"percent": 50}}},
        )
        self.assertEqual(event, {"component": "progress", "props": {"percent": 50}})

    def test_file_tools_map_to_cards(self):
        read = _tool_ui_event("read_file", {"file_path": "/notes.md"}, "hello")
        self.assertEqual(read["component"], "file-read")
        self.assertEqual(read["props"]["path"], "/notes.md")

        diff = _tool_ui_event(
            "edit_file",
            {"file_path": "/notes.md", "old_string": "old", "new_string": "new"},
            "updated",
        )
        self.assertEqual(diff["component"], "file-diff")
        self.assertEqual(diff["props"]["new_string"], "new")

    def test_read_only_tool_result_is_structured(self):
        result = _tool_ui_event("ls", {"path": "/"}, '{"files": ["notes.md"]}')
        self.assertEqual(result["component"], "result")
        self.assertEqual(result["props"]["data"]["files"], ["notes.md"])

    def test_json_safe_removes_non_serializable_values(self):
        value = _json_safe({"items": (1, object())})
        self.assertEqual(value["items"][0], 1)
        self.assertIsInstance(value["items"][1], str)

    def test_interrupt_resume_failures_are_not_retryable(self):
        error = _agent_error_payload(
            RuntimeError("Thread has 1 pending interrupt(s) not addressed by resume"),
            interrupted=False,
            thread_id="thread-1",
        )
        self.assertEqual(error["code"], "interrupt_resume_failed")
        self.assertFalse(error["retryable"])

    def test_history_restores_structured_tool_cards(self):
        messages = _conversation_history_messages([
            FakeMessage("human", "show chart"),
            FakeMessage(
                "ai",
                "",
                tool_calls=[
                    {
                        "id": "call-1",
                        "name": "render_ui",
                        "args": {
                            "component": "chart",
                            "props": {
                                "spec": {
                                    "type": "line",
                                    "xField": "month",
                                    "series": [{"field": "value"}],
                                    "data": [{"month": "Jan", "value": 1}],
                                }
                            },
                        },
                    }
                ],
            ),
            FakeMessage(
                "tool",
                '{"ui":{"component":"chart","props":{"spec":{"type":"line"}}}}',
                tool_call_id="call-1",
                name="render_ui",
            ),
            FakeMessage("ai", "done"),
        ])

        self.assertEqual(messages[1]["toolCalls"][0]["status"], "complete")
        self.assertEqual(messages[1]["toolCalls"][0]["name"], "render_ui")
        self.assertEqual(messages[1]["toolCalls"][0]["result"]["ui"]["component"], "chart")

    def test_history_assigns_multiple_tool_results_to_the_calling_ai_message(self):
        messages = _conversation_history_messages([
            FakeMessage(
                "ai",
                "",
                tool_calls=[
                    {"id": "chart-call", "name": "render_ui", "args": {"component": "chart"}},
                    {"id": "diagram-call", "name": "render_ui", "args": {"component": "mermaid"}},
                ],
            ),
            FakeMessage("tool", '{"ui":{"component":"chart","props":{"spec":{"type":"line"}}}}', tool_call_id="chart-call"),
            FakeMessage("ai", "between"),
            FakeMessage("tool", '{"ui":{"component":"mermaid","props":{"code":"flowchart LR\\nA-->B"}}}', tool_call_id="diagram-call"),
        ])

        first_tool_calls = messages[0]["toolCalls"]
        self.assertEqual(first_tool_calls[0]["result"]["ui"]["component"], "chart")
        self.assertEqual(first_tool_calls[1]["result"]["ui"]["component"], "mermaid")
        self.assertEqual(len(messages), 1)
        self.assertEqual(messages[0]["content"], "between")

    def test_history_groups_ai_tool_rounds_into_one_assistant_turn(self):
        messages = _conversation_history_messages([
            FakeMessage("human", "first question"),
            FakeMessage("ai", "Checking the files."),
            FakeMessage("ai", "", tool_calls=[{"id": "ls-1", "name": "ls", "args": {}}]),
            FakeMessage("tool", "facts.md", tool_call_id="ls-1"),
            FakeMessage("ai", "I found the file.", tool_calls=[{"id": "read-1", "name": "read_file", "args": {"file_path": "facts.md"}}]),
            FakeMessage("tool", "remembered facts", tool_call_id="read-1"),
            FakeMessage("ai", "Here is the answer."),
            FakeMessage("human", "second question"),
            FakeMessage("ai", "A separate answer."),
        ])

        self.assertEqual([message["role"] for message in messages], ["user", "agent", "user", "agent"])
        assistant = messages[1]
        self.assertEqual(assistant["content"], "Checking the files.\n\nI found the file.\n\nHere is the answer.")
        self.assertEqual([call["id"] for call in assistant["toolCalls"]], ["ls-1", "read-1"])
        self.assertEqual([item["id"] for item in assistant["activityOrder"]], ["ls-1", "read-1"])

    def test_default_agent_skill_migration_is_idempotent_and_preserves_existing_skills(self):
        existing_skill_id = str(uuid4())
        code_review_id = str(uuid4())
        visualization_id = str(uuid4())
        conn = FakeMigrationConnection(
            agent_id=uuid4(),
            model_id=uuid4(),
            initial_skill_ids=[existing_skill_id, code_review_id],
        )

        repository = PlatformRepository.__new__(PlatformRepository)
        self.run_async(repository._ensure_default_agent_skills(conn, [code_review_id, visualization_id]))
        self.assertEqual(conn.config["skill_ids"], [existing_skill_id, code_review_id, visualization_id])
        self.assertEqual(conn.config["other"], "kept")
        self.assertEqual(conn.version, 4)
        self.assertEqual(len(conn.updates), 1)
        self.assertEqual(len(conn.version_rows), 1)

        self.run_async(repository._ensure_default_agent_skills(conn, [code_review_id, visualization_id]))
        self.assertEqual(conn.config["skill_ids"], [existing_skill_id, code_review_id, visualization_id])
        self.assertEqual(len(conn.updates), 1)
        self.assertEqual(len(conn.version_rows), 1)

    def run_async(self, coroutine):
        import asyncio

        return asyncio.run(coroutine)


if __name__ == "__main__":
    unittest.main()
