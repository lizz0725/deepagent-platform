"""Shared tools, runtime context, and memory configuration."""

from __future__ import annotations

from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Callable

from langchain.agents.middleware import AgentMiddleware
from langchain.agents.middleware.types import ModelRequest
from langchain.tools import tool

MEMORY_DIR = "/memories/"
MEMORY_PATHS = [
    f"{MEMORY_DIR}profile.md",
    f"{MEMORY_DIR}preferences.md",
    f"{MEMORY_DIR}facts.md",
    f"{MEMORY_DIR}conversation-summary.md",
]

MCP_CONFIG = {
    "mcpServers": {
        "docs-langchain": {"url": "https://docs.langchain.com/mcp"},
        "reference-langchain": {"url": "https://reference.langchain.com/mcp"},
    }
}


@dataclass
class Context:
    """Per-run context used to scope memory and choose thinking mode."""

    user_id: str
    thinking: bool = False


class ThinkingModeMiddleware(AgentMiddleware):
    """Apply DeepSeek thinking mode per invocation without rebuilding the agent."""

    @staticmethod
    def _model(request: ModelRequest):
        context = request.runtime.context
        # Prefer the per-run configurable value passed directly to agent.astream.
        runtime_config = getattr(request.runtime, "config", {}) or {}
        configurable = runtime_config.get("configurable", {}) if isinstance(runtime_config, dict) else {}
        if "thinking" in configurable:
            enabled = bool(configurable["thinking"])
        elif isinstance(context, dict):
            enabled = bool(context.get("thinking", True))
        else:
            enabled = bool(getattr(context, "thinking", True))
        # ChatDeepSeek supports this extra_body payload for both ainvoke and astream.
        return request.model.bind(
            extra_body={"thinking": {"type": "enabled" if enabled else "disabled"}}
        )

    def wrap_model_call(self, request, handler):
        return handler(replace(request, model=self._model(request)))

    async def awrap_model_call(self, request, handler):
        return await handler(replace(request, model=self._model(request)))


def memory_namespace(runtime) -> tuple[str, ...]:
    """Store namespace: one isolated memory space per user."""
    user_id = getattr(runtime.context, "user_id", None) if runtime.context else None
    return (user_id or "anonymous", "memories")


@tool
def project_status() -> str:
    """List the current project directory and a small set of files."""
    root = Path.cwd()
    files = sorted(
        str(path.relative_to(root))
        for path in root.rglob("*")
        if path.is_file() and ".git" not in path.parts and ".venv" not in path.parts
    )[:50]
    return f"Project: {root}\nFiles (up to 50):\n" + "\n".join(files)


@tool
def add_numbers(left: float, right: float) -> str:
    """Add two numbers and return the exact result."""
    return str(left + right)


@tool
def move_file(source: str, destination: str) -> str:
    """Move a local project file; paths are virtual paths such as /notes.md."""
    root = Path.cwd().resolve()

    def resolve_local(path: str) -> Path:
        if not path.startswith("/") or path == MEMORY_DIR or path.startswith(MEMORY_DIR):
            raise ValueError("move_file 只允许操作本地项目文件，不能操作 /memories/。")
        resolved = (root / path.lstrip("/")).resolve()
        if resolved != root and root not in resolved.parents:
            raise ValueError("文件路径必须位于当前项目目录内。")
        return resolved

    source_path = resolve_local(source)
    destination_path = resolve_local(destination)
    if not source_path.is_file():
        raise FileNotFoundError(f"源文件不存在：{source}")
    if destination_path.exists():
        raise FileExistsError(f"目标文件已存在：{destination}")
    if not destination_path.parent.is_dir():
        raise FileNotFoundError(f"目标目录不存在，请先创建：{destination_path.parent}")

    source_path.rename(destination_path)
    return f"已移动：{source} -> {destination}"

__all__ = [
    "Context",
    "MEMORY_DIR",
    "MEMORY_PATHS",
    "MCP_CONFIG",
    "add_numbers",
    "memory_namespace",
    "move_file",
    "project_status",
    "ThinkingModeMiddleware",
]
