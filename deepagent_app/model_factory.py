"""Provider-neutral chat model construction and connectivity helpers."""

from __future__ import annotations

import os
from typing import Any

import httpx
from langchain_openai import ChatOpenAI

from .model_secrets import decrypt_secret
from .platform_config import ModelConfig


PROVIDER_CATALOG: list[dict[str, Any]] = [
    {
        "id": "deepseek",
        "name": "DeepSeek",
        "base_url": "https://api.deepseek.com",
        "key_env": "DEEPSEEK_API_KEY",
        "balance_url": "https://api.deepseek.com/user/balance",
        "compatible": False,
    },
    {
        "id": "zhipu",
        "name": "智谱 GLM",
        "base_url": "https://open.bigmodel.cn/api/paas/v4",
        "key_env": "ZHIPUAI_API_KEY",
        "compatible": True,
        "balance_note": "智谱未提供面向 API Key 的公开余额接口，请到控制台查看用量。",
    },
    {
        "id": "qwen",
        "name": "通义千问",
        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "key_env": "DASHSCOPE_API_KEY",
        "compatible": True,
        "balance_note": "百炼的账户余额、免费额度和用量在控制台查看；API 可查询模型列表及限额。",
    },
    {
        "id": "kimi",
        "name": "Kimi",
        "base_url": "https://api.moonshot.cn/v1",
        "key_env": "MOONSHOT_API_KEY",
        "compatible": True,
        "balance_note": "Kimi 未提供面向 API Key 的公开余额接口，请到控制台查看用量。",
    },
    {
        "id": "openai",
        "name": "OpenAI",
        "base_url": "https://api.openai.com/v1",
        "key_env": "OPENAI_API_KEY",
        "compatible": True,
        "balance_note": "OpenAI API Key 没有通用的账户余额接口；用量和账单接口需要组织级权限。",
    },
    {
        "id": "custom",
        "name": "自定义 OpenAI 兼容",
        "base_url": "",
        "key_env": "",
        "compatible": True,
        "balance_note": "请在模型配置中填写该服务商提供的余额接口地址。",
    },
]


def resolve_secret(secret_ref: str | None) -> str | None:
    """Resolve an encrypted UI secret or a backwards-compatible env reference."""
    if not secret_ref:
        return None
    secret_ref = secret_ref.strip()
    key = secret_ref.removeprefix("env:")
    if key != secret_ref and key:
        return os.getenv(key)
    # Legacy records may contain an env var name; do not treat arbitrary
    # values as secrets so API responses can safely echo api_key_ref.
    if secret_ref.isidentifier() and secret_ref.isupper():
        return os.getenv(secret_ref)
    return decrypt_secret(secret_ref)


def _resolve_api_key(provider: str, secret_ref: str | None) -> str:
    """Resolve a provider key without ever treating a database field as plaintext."""
    defaults = _provider_defaults(provider.lower())
    if secret_ref:
        api_key = resolve_secret(secret_ref)
        if api_key:
            return api_key
        if secret_ref.startswith("env:"):
            env_name = secret_ref.removeprefix("env:").strip() or "（空）"
            raise RuntimeError(f"服务端环境变量 {env_name} 未配置或为空")
        if secret_ref.isidentifier() and secret_ref.isupper():
            raise RuntimeError(f"服务端环境变量 {secret_ref} 未配置或为空")
        raise RuntimeError("API Key 配置格式无效：请在模型页面输入真实 API Key，或填写 env:环境变量名")
    default_env = defaults.get("key_env")
    api_key = os.getenv(default_env or "")
    if api_key:
        return api_key
    if default_env:
        raise RuntimeError(f"未找到 API Key：请在服务端 .env 配置 {default_env}，或填写 env:{default_env}")
    raise RuntimeError("未配置 API Key：请在服务端 .env 配置环境变量，并在表单填写 env:变量名")


def _provider_defaults(provider: str) -> dict[str, Any]:
    return next((item for item in PROVIDER_CATALOG if item["id"] == provider), PROVIDER_CATALOG[-1])


def build_chat_model(record: dict[str, Any]):
    config = ModelConfig.model_validate(record)
    provider = config.provider.lower()
    defaults = _provider_defaults(provider)
    api_key = _resolve_api_key(provider, config.api_key_ref)
    options = dict(config.config or {})
    options.setdefault("temperature", 0)
    options.setdefault("timeout", 120)
    options.setdefault("max_retries", 2)
    base_url = config.base_url or defaults.get("base_url") or None
    if provider == "deepseek":
        from langchain_deepseek import ChatDeepSeek

        return ChatDeepSeek(
            model=config.model_name,
            api_key=api_key,
            base_url=base_url,
            **options,
        )
    return ChatOpenAI(
        model=config.model_name,
        api_key=api_key,
        base_url=base_url,
        **options,
    )


async def list_provider_models(
    provider: str,
    *,
    base_url: str | None = None,
    api_key_ref: str | None = None,
    config: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    defaults = _provider_defaults(provider.lower())
    model_config = config or {}
    endpoint = str(model_config.get("models_url") or "").strip()
    if not endpoint:
        endpoint = (base_url or defaults.get("base_url") or "").rstrip("/") + "/models"
    api_key = _resolve_api_key(provider, api_key_ref)
    async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
        response = await client.get(endpoint, headers={"Authorization": f"Bearer {api_key}"})
        response.raise_for_status()
        payload = response.json()
    return _normalize_model_items(payload)


def _normalize_model_items(payload: Any) -> list[dict[str, Any]]:
    """Normalize OpenAI-compatible and vendor-native model list responses."""
    if isinstance(payload, list):
        candidates = payload
    elif isinstance(payload, dict):
        candidates = payload.get("data")
        if not isinstance(candidates, list):
            output = payload.get("output")
            candidates = output.get("models") if isinstance(output, dict) else None
        if not isinstance(candidates, list):
            candidates = payload.get("models")
    else:
        candidates = []

    items: list[dict[str, Any]] = []
    for item in candidates:
        if not isinstance(item, dict):
            continue
        model_id = item.get("id") or item.get("model") or item.get("model_id") or item.get("model_name")
        if not model_id:
            continue
        items.append(
            {
                "id": str(model_id),
                "owned_by": str(item.get("owned_by") or item.get("provider") or item.get("inference_provider") or ""),
                "name": str(item.get("name") or ""),
                "description": str(item.get("description") or ""),
            }
        )
    return items


_BALANCE_AMOUNT_LABELS = {
    "total_balance": "账户余额",
    "available_balance": "可用余额",
    "remaining_balance": "剩余余额",
    "remaining": "剩余额度",
    "balance": "余额",
    "amount": "余额",
}
_BALANCE_CURRENCY_KEYS = ("currency", "currency_code", "unit")


def _normalize_balance_items(payload: Any) -> list[dict[str, str]]:
    """Extract human-readable balances from common provider response shapes.

    Providers do not share a balance schema.  Returning this small normalized
    surface prevents the admin UI from exposing a raw vendor response (which
    can be large and unstable) just to show a balance amount.
    """

    items: list[dict[str, str]] = []
    seen: set[tuple[str, str, str]] = set()

    def visit(value: Any, inherited_currency: str = "") -> None:
        if isinstance(value, list):
            for entry in value:
                visit(entry, inherited_currency)
            return
        if not isinstance(value, dict):
            return

        currency = next(
            (
                str(value[key]).strip()
                for key in _BALANCE_CURRENCY_KEYS
                if value.get(key) not in (None, "")
            ),
            inherited_currency,
        )
        for key, label in _BALANCE_AMOUNT_LABELS.items():
            amount = value.get(key)
            if isinstance(amount, (str, int, float)) and str(amount).strip():
                normalized = (label, str(amount).strip(), currency)
                if normalized not in seen:
                    seen.add(normalized)
                    items.append(
                        {
                            "label": label,
                            "amount": normalized[1],
                            "currency": currency,
                        }
                    )
                break
        for child in value.values():
            if isinstance(child, (dict, list)):
                visit(child, currency)

    visit(payload)
    return items


async def test_model(record: dict[str, Any]) -> dict[str, Any]:
    model = build_chat_model(record)
    response = await model.ainvoke("请只回复 OK")
    content = response.content if isinstance(response.content, str) else str(response.content)
    return {"ok": True, "model": record.get("model_name"), "preview": content[:120]}


async def query_balance(record: dict[str, Any]) -> dict[str, Any]:
    config = record.get("config") or {}
    provider = str(record.get("provider") or "").lower()
    defaults = _provider_defaults(provider)
    balance_url = config.get("balance_url") or defaults.get("balance_url")
    if not balance_url:
        return {
            "supported": False,
            "provider": provider,
            "message": defaults.get("balance_note") or "该供应商未提供可用的公开余额查询接口",
        }
    api_key = _resolve_api_key(record.get("provider", ""), record.get("api_key_ref"))
    async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
        response = await client.get(balance_url, headers={"Authorization": f"Bearer {api_key}"})
        response.raise_for_status()
        balances = _normalize_balance_items(response.json())
    if not balances:
        return {
            "supported": True,
            "provider": provider,
            "balances": [],
            "message": "余额接口响应成功，但未识别到可展示的余额字段。",
        }
    return {
        "supported": True,
        "provider": provider,
        "balances": balances,
        "message": "余额查询成功",
    }


__all__ = [
    "PROVIDER_CATALOG",
    "build_chat_model",
    "list_provider_models",
    "query_balance",
    "resolve_secret",
    "test_model",
]
