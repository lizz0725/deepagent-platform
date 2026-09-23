"""Reusable streaming console conversation helper for LangGraph agents."""

from __future__ import annotations

from typing import Any


class StreamingConversation:
    """Stream assistant text to the console while preserving agent state."""

    def __init__(
        self,
        agent: Any,
        *,
        config: dict[str, Any] | None = None,
        thread_id: str = "default-conversation",
        context: Any = None,
        prompt_label: str = "你：",
        answer_label: str = "Agent：",
    ) -> None:
        self.agent = agent
        # Prefer an explicit LangGraph config. `thread_id` remains as a
        # convenience/backward-compatible shortcut for simple callers.
        self.config = config or {"configurable": {"thread_id": thread_id}}
        self.context = context
        self.prompt_label = prompt_label
        self.answer_label = answer_label

    @staticmethod
    def _text(content: object) -> str:
        if isinstance(content, str):
            return content
        if isinstance(content, list):
            return "".join(
                str(block.get("text", ""))
                for block in content
                if isinstance(block, dict)
                and block.get("type") in {"text", "output_text"}
            )
        return "" if content is None else str(content)

    async def ask(self, question: str) -> str:
        """Send one question, stream its answer, and return the full text."""
        answer_parts: list[str] = []
        print(f"\n{self.answer_label}", end="", flush=True)

        async for chunk in self.agent.astream(
            {"messages": [{"role": "user", "content": question}]},
            config=self.config,
            context=self.context,
            stream_mode="messages",
            version="v2",
        ):
            if chunk.get("type") != "messages":
                continue
            message, _metadata = chunk["data"]
            if getattr(message, "type", None) != "AIMessageChunk":
                continue
            text = self._text(message.content)
            if text:
                answer_parts.append(text)
                print(text, end="", flush=True)

        print()
        return "".join(answer_parts)

    async def run_console(self) -> None:
        """Run a one-question/one-answer console loop."""
        print("\nDeep Agent 已启动，可开始提问。输入 /quit 或 /exit 退出。")
        while True:
            try:
                question = input(f"\n{self.prompt_label}").strip()
            except (EOFError, KeyboardInterrupt):
                print("\n已退出。")
                return

            if not question:
                continue
            if question.lower() in {"/quit", "/exit", "quit", "exit"}:
                print("再见！")
                return

            try:
                await self.ask(question)
            except Exception as exc:
                print(f"\n调用失败：{exc}")


__all__ = ["StreamingConversation"]
