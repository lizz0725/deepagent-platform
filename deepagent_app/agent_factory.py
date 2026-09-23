"""Shared Deep Agent construction for CLI and Web entrypoints."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Sequence

from deepagents import create_deep_agent
from deepagents.backends import CompositeBackend, FilesystemBackend, StoreBackend
from deepagents.middleware.summarization import SummarizationMiddleware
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
    ThinkingModeMiddleware,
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
    summarization = SummarizationMiddleware(
        model=model,
        backend=backend,
        trigger=[("tokens", 12_000), ("messages", 10)],
        keep=("messages", 20),
        trim_tokens_to_summarize=4_000,
        summary_prompt=(
            "请把以下历史对话压缩成可继续工作的中文摘要。必须保留："
            "用户目标、已确认事实、关键决策、已完成操作、文件路径、工具结果、"
            "未完成事项和限制条件。不要编造信息；如果某项没有内容就省略。"
            "输出结构：\n"
            "## 当前目标\n## 关键上下文\n## 已完成事项\n"
            "## 文件与工具\n## 待办与限制\n\n"
            "历史消息：\n{messages}"
        ),
    )
    return create_deep_agent(
        model=model,
        tools=[project_status, add_numbers, move_file, *mcp_tools],
        backend=backend,
        middleware=[summarization, ThinkingModeMiddleware()],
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
