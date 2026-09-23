"""Centralized model initialization.

Add future initialized models in this module and import them from callers, for example:

    from deepagent_app.models import deepseek_chat
"""

from __future__ import annotations

import os

from dotenv import load_dotenv
from langchain_deepseek import ChatDeepSeek


load_dotenv()


def _required_api_key() -> str:
    api_key = os.getenv("DEEPSEEK_API_KEY")
    if not api_key or api_key == "your-deepseek-api-key-here":
        raise RuntimeError(
            "请先在项目根目录 .env 中配置真实的 DEEPSEEK_API_KEY。"
        )
    return api_key


def create_deepseek_chat() -> ChatDeepSeek:
    """Create the default DeepSeek chat model used by the demo."""
    return ChatDeepSeek(
        model=os.getenv("DEEPSEEK_MODEL", "deepseek-chat"),
        api_key=_required_api_key(),
        temperature=0,
        timeout=120,
        max_retries=2,
    )


# Public model instance. Add more initialized models here as the project grows.
deepseek_chat = create_deepseek_chat()

__all__ = ["deepseek_chat", "create_deepseek_chat"]
