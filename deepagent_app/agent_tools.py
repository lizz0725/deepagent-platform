"""Shared tools, runtime context, and memory configuration."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import Any, Callable
from typing_extensions import TypedDict

from langchain.agents.middleware import AgentMiddleware
from langchain.tools import ToolRuntime
from langchain.agents.middleware.types import ModelRequest
from langchain.tools import tool
from langgraph.types import interrupt

MEMORY_DIR = "/memories/"
SKILLS_DIR = "/skills/"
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


class Context(TypedDict, total=False):
    """Per-run context used to scope memory and choose thinking mode."""

    user_id: str
    thinking: bool
    workspace_path: str


def _workspace_from_runtime(runtime: ToolRuntime) -> Path:
    """Resolve the server-selected workspace used by filesystem tools."""
    workspace_path = runtime.context.get("workspace_path") if runtime.context else None
    if workspace_path:
        return Path(workspace_path).resolve()
    return Path.cwd().resolve()


class ThinkingModeMiddleware(AgentMiddleware):
    """Apply DeepSeek thinking mode per invocation without rebuilding the agent."""

    @staticmethod
    def _model(request: ModelRequest):
        # Thinking is intentionally disabled globally to control token usage.
        return request.model.bind(
            extra_body={"thinking": {"type": "disabled"}}
        )

    def wrap_model_call(self, request, handler):
        return handler(replace(request, model=self._model(request)))

    async def awrap_model_call(self, request, handler):
        return await handler(replace(request, model=self._model(request)))


def memory_namespace(runtime) -> tuple[str, ...]:
    """Store namespace: one isolated memory space per user."""
    context = runtime.context or {}
    user_id = context.get("user_id") if isinstance(context, dict) else getattr(context, "user_id", None)
    return (user_id or "anonymous", "memories")


@tool
def ask_user(
    question: str,
    options: list[dict[str, Any]] | None = None,
    allow_custom: bool = True,
    multiple: bool = False,
) -> dict[str, Any]:
    """Ask the user a structured question and pause until they respond."""
    return interrupt({
        "type": "question",
        "question": question,
        "options": options or [],
        "allow_custom": allow_custom,
        "multiple": multiple,
    })


@tool
def render_ui(component: str, props: dict[str, Any] | None = None) -> dict[str, Any]:
    """Render a registered structured UI card without pausing the agent."""
    return {"ui": {"component": component, "props": props or {}}}


@tool
def project_status(runtime: ToolRuntime) -> str:
    """List the current project directory and a small set of files."""
    root = _workspace_from_runtime(runtime)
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
def move_file(source: str, destination: str, runtime: ToolRuntime) -> str:
    """Move a local project file; paths are virtual paths such as /notes.md."""
    root = _workspace_from_runtime(runtime)

    def resolve_local(path: str) -> Path:
        managed_path = (
            path.rstrip("/") in {MEMORY_DIR.rstrip("/"), SKILLS_DIR.rstrip("/")}
            or path == MEMORY_DIR
            or path.startswith(MEMORY_DIR)
            or path == SKILLS_DIR
            or path.startswith(SKILLS_DIR)
        )
        if not path.startswith("/") or managed_path:
            raise ValueError(
                "move_file 只允许操作本地 Workspace 文件，不能操作 /memories/ 或只读的 /skills/。"
            )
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
    "SKILLS_DIR",
    "MCP_CONFIG",
    "add_numbers",
    "memory_namespace",
    "move_file",
    "project_status",
    "render_ui",
    "ThinkingModeMiddleware",
]
