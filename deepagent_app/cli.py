"""Deep Agents + DeepSeek + LangChain MCP CLI demo."""

from __future__ import annotations

import argparse
import asyncio
import os

from dotenv import load_dotenv
from langchain.mcp import MCPAdapter
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.store.postgres import AsyncPostgresStore

from .agent_factory import build_deep_agent
from .agent_tools import Context, MCP_CONFIG


async def inspect_store(store: AsyncPostgresStore, user_id: str | None = None) -> None:
    """Print stored memories, optionally scoped to one user."""
    namespaces = [(user_id, "memories")] if user_id else await store.alist_namespaces(max_depth=2)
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
    parser.add_argument("--mcp-only", action="store_true", help="Only list discovered MCP tools")
    parser.add_argument("--inspect-store", action="store_true", help="Print PostgreSQL store contents")
    parser.add_argument("--user", default=os.getenv("DEMO_USER_ID", "zhuangzhuang"))
    parser.add_argument("--thread-id", default=None, help="Conversation thread ID")
    args = parser.parse_args()
    thread_id = args.thread_id or os.getenv("DEMO_THREAD_ID") or f"deepseek-demo-{args.user}"

    async with MCPAdapter(MCP_CONFIG) as adapter:
        mcp_tools = await adapter.list_tools()
        print(f"MCP connected: discovered {len(mcp_tools)} tools")
        for mcp_tool in mcp_tools:
            print(f"  - {mcp_tool.name}")
        if args.mcp_only:
            return

        from .models import deepseek_flash
        from .streaming import StreamingConversation

        database_uri = os.getenv(
            "POSTGRES_URI",
            "postgresql://deepagent:deepagent@localhost:5432/deepagent",
        )
        async with (
            AsyncPostgresSaver.from_conn_string(database_uri) as checkpointer,
            AsyncPostgresStore.from_conn_string(database_uri) as store,
        ):
            await checkpointer.setup()
            await store.setup()
            if args.inspect_store:
                await inspect_store(store, user_id=args.user)
                return

            agent = build_deep_agent(
                model=deepseek_flash,
                checkpointer=checkpointer,
                store=store,
                mcp_tools=mcp_tools,
            )
            conversation = StreamingConversation(
                agent,
                config={"configurable": {"thread_id": thread_id}},
                context=Context(user_id=args.user),
                prompt_label="你：",
                answer_label="Agent：",
            )
            print(f"当前用户：{args.user}\n当前会话：{thread_id}")
            await conversation.run_console()
            await inspect_store(store, user_id=args.user)


if __name__ == "__main__":
    asyncio.run(run_demo())
