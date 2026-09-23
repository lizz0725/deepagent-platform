"""Deep Agents + DeepSeek + LangChain MCP demo.

Run with:
    source .venv/bin/activate
    python deep_agent_demo.py
    python deep_agent_demo.py --user alice
    python deep_agent_demo.py --mcp-only
    python deep_agent_demo.py --inspect-store

The default mode starts an interactive one-question/one-answer console.
Long-term memory written by the agent under /memories/ is persisted to the
PostgreSQL store and survives across conversations.

Memory is scoped per user: the store namespace is `(<user_id>, "memories")`,
so different `--user` values get fully isolated memory files.
"""

from __future__ import annotations

import argparse
import asyncio
import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv
from deepagents import create_deep_agent
from deepagents.backends import (
    CompositeBackend,
    FilesystemBackend,
    StateBackend,
    StoreBackend,
)
from langchain.tools import tool
from langchain.mcp import MCPAdapter
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.store.postgres import AsyncPostgresStore


# Long-term memory files. Each path becomes a separate key in the PostgreSQL
# store, under the current user's namespace.
MEMORY_DIR = "/memories/"
MEMORY_PATHS = [
    f"{MEMORY_DIR}profile.md",
    f"{MEMORY_DIR}preferences.md",
    f"{MEMORY_DIR}facts.md",
    f"{MEMORY_DIR}conversation-summary.md",
]


@dataclass
class Context:
    """Per-run runtime context.

    `user_id` scopes long-term memory so each user gets an isolated copy of
    the memory file. Pass it via `agent.ainvoke(..., context=Context(...))`.
    """

    user_id: str


def memory_namespace(rt) -> tuple[str, ...]:
    """Namespace factory: isolate memory per user.

    Reads `user_id` from the runtime context, so the store namespace becomes
    e.g. `("zhuangzhuang", "memories")`. Falls back to a shared namespace when
    no user_id is supplied.
    """
    user_id = getattr(rt.context, "user_id", None) if rt.context else None
    return (user_id or "anonymous", "memories")


MCP_CONFIG = {
    "mcpServers": {
        "docs-langchain": {
            "url": "https://docs.langchain.com/mcp",
        },
        "reference-langchain": {
            "url": "https://reference.langchain.com/mcp",
        },
    }
}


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


async def inspect_store(store: AsyncPostgresStore, user_id: str | None = None) -> None:
    """Print stored memories, optionally scoped to one user."""
    if user_id:
        namespaces = [(user_id, "memories")]
    else:
        # Discover every per-user namespace that exists.
        namespaces = await store.alist_namespaces(max_depth=2)

    if not namespaces:
        print("\n[store] 没有任何 namespace —— agent 还没有写入任何长期记忆。")
        return

    for namespace in namespaces:
        items = await store.asearch(namespace, limit=100)
        print(f"\n[store] namespace={namespace} items={len(items)}")
        for item in items:
            print(f"[store]   key={item.key} updated_at={item.updated_at}")
            print(f"[store]   value={item.value}")


async def run_demo() -> None:
    load_dotenv()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--mcp-only",
        action="store_true",
        help="Only connect to MCP servers and list discovered tools; no model key needed",
    )
    parser.add_argument(
        "--inspect-store",
        action="store_true",
        help="Print the contents of the PostgreSQL store and exit",
    )
    parser.add_argument(
        "--user",
        default=os.getenv("DEMO_USER_ID", "zhuangzhuang"),
        help="User ID used to scope long-term memory (default: zhuangzhuang)",
    )
    parser.add_argument(
        "--thread-id",
        default=None,
        help="Conversation thread ID for the PostgreSQL checkpointer; defaults to deepseek-demo-<user>",
    )
    args = parser.parse_args()
    thread_id = (
        args.thread_id
        or os.getenv("DEMO_THREAD_ID")
        or f"deepseek-demo-{args.user}"
    )

    # Keep the adapter and PostgreSQL contexts open while the agent is running.
    async with MCPAdapter(MCP_CONFIG) as adapter:
        mcp_tools = await adapter.list_tools()
        print(f"MCP connected: discovered {len(mcp_tools)} tools")
        for mcp_tool in mcp_tools:
            print(f"  - {mcp_tool.name}")

        if args.mcp_only:
            return

        from models import deepseek_chat
        from streaming import StreamingConversation

        database_uri = os.getenv(
            "POSTGRES_URI",
            "postgresql://deepagent:deepagent@localhost:5432/deepagent",
        )
        print("Connecting to PostgreSQL...")
        async with (
            AsyncPostgresSaver.from_conn_string(database_uri) as checkpointer,
            AsyncPostgresStore.from_conn_string(database_uri) as store,
        ):
            # Create the LangGraph tables on first startup. These calls are safe
            # to leave enabled; setup() uses CREATE TABLE IF NOT EXISTS.
            await checkpointer.setup()
            await store.setup()

            if args.inspect_store:
                await inspect_store(store, user_id=args.user)
                return

            # Route /memories/ to the PostgreSQL store (cross-thread, durable),
            # keep everything else thread-scoped in StateBackend, and expose the
            # real project directory read-only-ish under /project/.
            backend = CompositeBackend(
                default=StateBackend(),
                routes={
                    MEMORY_DIR: StoreBackend(
                        namespace=memory_namespace,
                    ),
                    "/project/": FilesystemBackend(
                        root_dir=Path.cwd(),
                        virtual_mode=True,
                    ),
                },
            )
            agent = create_deep_agent(
                model=deepseek_chat,
                tools=[project_status, add_numbers, *mcp_tools],
                backend=backend,
                memory=MEMORY_PATHS,
                context_schema=Context,
                checkpointer=checkpointer,
                store=store,
                system_prompt=(
                    "你是一个 Deep Agent demo。优先使用工具而不是猜测。"
                    "本地工具用于项目状态和计算；回答 LangChain、LangGraph、"
                    "Deep Agents 问题时，必须优先使用 LangChain MCP 文档工具，"
                    "并明确说明信息来自哪个 MCP 服务。\n\n"
                    "长期记忆会跨对话保留，请按内容类型写入对应文件："
                    f"{MEMORY_DIR}profile.md 保存用户身份、背景和基本资料；"
                    f"{MEMORY_DIR}preferences.md 保存用户偏好、习惯和表达方式；"
                    f"{MEMORY_DIR}facts.md 保存稳定且值得长期记住的事实；"
                    f"{MEMORY_DIR}conversation-summary.md 保存重要的长期对话总结。"
                    "当用户透露了值得长期记住的信息时，使用 edit_file 更新对应文件，"
                    "不要把所有内容都写入同一个文件，也不要记录一次性的、无关紧要的内容。"
                ),
            )

            agent_config = {"configurable": {"thread_id": thread_id}}
            conversation = StreamingConversation(
                agent,
                config=agent_config,
                context=Context(user_id=args.user),
                prompt_label="你：",
                answer_label="Agent：",
            )
            print(
                f"当前用户：{args.user}（记忆 namespace：({args.user}, 'memories')）\n"
                f"当前会话：{thread_id}"
            )
            await conversation.run_console()

            # Show what the agent actually persisted to PostgreSQL.
            await inspect_store(store, user_id=args.user)


if __name__ == "__main__":
    asyncio.run(run_demo())
