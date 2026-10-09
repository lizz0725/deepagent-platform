"""Regression tests for user workspaces and the managed Skill mount."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from deepagents.backends import FilesystemBackend

from deepagent_app.agent_runtime import AgentRuntimeManager
from deepagent_app.platform_config import AgentConfig
from deepagent_app.read_only_backend import ReadOnlyBackend


class WorkspaceSecurityTests(unittest.TestCase):
    def test_workspace_is_confined_to_the_user_namespace(self):
        with tempfile.TemporaryDirectory() as directory:
            manager = object.__new__(AgentRuntimeManager)
            manager.workspace_root = (Path(directory) / ".deepagent-workspaces").resolve()

            workspace = manager.workspace_for_user("0b8f7131-e313-41ff-bbe8-b66ff14cf5af")

            self.assertEqual(workspace.parent, manager.workspace_root)
            self.assertTrue(workspace.is_dir())
            self.assertEqual(workspace.stat().st_mode & 0o777, 0o700)
            with self.assertRaises(ValueError):
                manager.workspace_for_user("../another-user")

    def test_read_only_backend_allows_reads_but_denies_mutations(self):
        with tempfile.TemporaryDirectory() as directory:
            writable = FilesystemBackend(root_dir=Path(directory), virtual_mode=True)
            writable.write("/example/SKILL.md", "# Read-only skill")
            backend = ReadOnlyBackend(writable)

            self.assertEqual(backend.read("/example/SKILL.md").file_data["content"], "# Read-only skill")
            self.assertIn("read-only", backend.write("/example/new.md", "no").error or "")
            self.assertIn("read-only", backend.edit("/example/SKILL.md", "skill", "file").error or "")
            self.assertIn("read-only", backend.delete("/example/SKILL.md").error or "")
            self.assertEqual(backend.read("/example/SKILL.md").file_data["content"], "# Read-only skill")


class SkillMountTests(unittest.IsolatedAsyncioTestCase):
    async def test_only_selected_and_enabled_skills_are_staged(self):
        class Repository:
            def __init__(self, skills):
                self.skills = skills

            async def get_skill(self, skill_id):
                return self.skills.get(skill_id)

        class Store:
            def __init__(self):
                self.writes = []

            async def aput(self, namespace, key, value):
                self.writes.append((namespace, key, value))

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("selected", "disabled", "unselected"):
                path = root / "skills" / name
                path.mkdir(parents=True)
                (path / "SKILL.md").write_text(
                    f"---\nname: {name}\ndescription: test\n---\n", encoding="utf-8"
                )
            store = Store()
            manager = AgentRuntimeManager(
                Repository(
                    {
                        "selected": {"enabled": True, "validation_status": "valid", "path": "skills/selected"},
                        "disabled": {"enabled": False, "validation_status": "valid", "path": "skills/disabled"},
                        "unselected": {"enabled": True, "validation_status": "valid", "path": "skills/unselected"},
                    }
                ),
                checkpointer=None,
                store=store,
                project_root=root,
            )
            config = AgentConfig(
                name="Workspace agent",
                system_prompt="Help with files.",
                model_id="00000000-0000-0000-0000-000000000001",
                skill_ids=["selected", "disabled"],
            )

            paths, _backend = await manager._mount_enabled_skills(
                config,
                {"id": "agent-1", "version": 1},
                user_id="user-1",
            )

            self.assertEqual(paths, ["/skills/selected"])
            self.assertEqual([key for _, key, _ in store.writes], ["/selected/SKILL.md"])


if __name__ == "__main__":
    unittest.main()
