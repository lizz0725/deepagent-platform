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


def _create_deepseek(model: str, *, thinking: bool | None = None) -> ChatDeepSeek:
    """Create a configured DeepSeek chat model instance."""
    kwargs = {
        "model": model,
        "api_key": _required_api_key(),
        "temperature": 0,
        "timeout": 120,
        "max_retries": 2,
    }
    if thinking is not None:
        kwargs["extra_body"] = {
            "thinking": {"type": "enabled" if thinking else "disabled"}
        }
    return ChatDeepSeek(**kwargs)


def create_deepseek_chat() -> ChatDeepSeek:
    """Create the original DeepSeek Chat model with thinking disabled by default."""
    return _create_deepseek(
        os.getenv("DEEPSEEK_MODEL", "deepseek-chat"), thinking=False
    )


def create_deepseek_flash(*, thinking: bool | None = None) -> ChatDeepSeek:
    """Create DeepSeek Flash with optional per-agent thinking mode."""
    return _create_deepseek(
        os.getenv("DEEPSEEK_FLASH_MODEL", "deepseek-flash"),
        thinking=thinking,
    )


# Keep one base model. Thinking is disabled at creation time and can be
# overridden per request by middleware.
deepseek_chat = create_deepseek_chat()
deepseek_flash = create_deepseek_flash(thinking=False)

__all__ = [
    "deepseek_chat",
    "deepseek_flash",
    "create_deepseek_chat",
    "create_deepseek_flash",
]
