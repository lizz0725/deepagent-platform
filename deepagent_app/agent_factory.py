"""Shared Deep Agent construction for CLI and Web entrypoints."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Sequence

from deepagents import create_deep_agent
from deepagents.backends import CompositeBackend, FilesystemBackend, StoreBackend
from langgraph.store.base import BaseStore
from langgraph.checkpoint.base import BaseCheckpointSaver

from .agent_tools import (
    Context,
    MEMORY_DIR,
    MEMORY_PATHS,
    add_numbers,
    memory_namespace,
    move_file,
    project_status,
)


def build_deep_agent(
    *,
    model: Any,
    checkpointer: BaseCheckpointSaver,
    store: BaseStore,
    mcp_tools: Sequence[Any] = (),
    project_root: Path | None = None,
):
    """Build the shared agent graph used by both application entrypoints."""
    root = (project_root or Path.cwd()).resolve()
    backend = CompositeBackend(
        # Ordinary paths are real local project files. /memories/ is durable Store.
        default=FilesystemBackend(root_dir=root, virtual_mode=True),
        routes={MEMORY_DIR: StoreBackend(namespace=memory_namespace)},
    )
    return create_deep_agent(
        model=model,
        tools=[project_status, add_numbers, move_file, *mcp_tools],
        backend=backend,
        interrupt_on={"delete": True, "move_file": True},
        memory=MEMORY_PATHS,
        context_schema=Context,
        checkpointer=checkpointer,
        store=store,
        system_prompt=(
            "你是一个 Deep Agent assistant。优先使用工具而不是猜测。"
            "回答 LangChain、LangGraph、Deep Agents 问题时，优先使用 MCP 文档工具。"
            "本地文件请直接使用项目内的虚拟路径，例如 /notes.md；"
            "不要使用 /Users/... 之类的绝对路径。"
            "长期记忆按类型写入 /memories/profile.md、preferences.md、facts.md "
            "或 conversation-summary.md，不要把所有记忆写入同一个文件。"
        ),
    )
