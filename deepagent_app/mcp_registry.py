"""MCP connection construction, discovery and health checks."""

from __future__ import annotations

from typing import Any

from langchain.mcp import MCPAdapter

from .platform_config import McpConfig
from .platform_repository import PlatformRepository


def mcp_target(record: dict[str, Any]) -> dict[str, Any]:
    config = McpConfig.model_validate(record)
    server: dict[str, Any]
    if config.normalized_transport == "stdio":
        if not config.command:
            raise ValueError("stdio MCP 必须提供 command")
        server = {
            "transport": "stdio",
            "command": config.command,
            "args": config.args,
        }
    else:
        if not config.endpoint:
            raise ValueError("HTTP MCP 必须提供 endpoint")
        server = {
            "transport": config.normalized_transport,
            "url": config.endpoint,
            "timeout": config.timeout_ms / 1000,
        }
        if config.headers:
            server["headers"] = config.headers
    return {"mcpServers": {config.name: server}}


async def discover_mcp(record: dict[str, Any]) -> dict[str, Any]:
    config = McpConfig.model_validate(record)
    async with MCPAdapter(mcp_target(record)) as adapter:
        tools = await adapter.list_tools(cache_mode="refresh")
    tool_items = {
        tool.name: {
            "name": tool.name,
            "description": getattr(tool, "description", "") or "",
            "schema": getattr(getattr(tool, "args_schema", None), "model_json_schema", lambda: {})(),
        }
        for tool in tools
    }
    return {"ok": True, "name": config.name, "tools": tool_items, "count": len(tool_items)}


async def discover_many(
    records: list[dict[str, Any]],
    *,
    allowed_tools: dict[str, set[str]] | None = None,
) -> tuple[list[Any], dict[str, Any]]:
    all_tools: list[Any] = []
    health: dict[str, Any] = {}
    for record in records:
        try:
            async with MCPAdapter(mcp_target(record)) as adapter:
                tools = await adapter.list_tools()
            enabled_tools = record.get("tools") or {}
            allowed_for_server = (allowed_tools or {}).get(str(record["id"]), set())
            selected = [
                tool for tool in tools
                if enabled_tools.get(tool.name, True) is not False
                and (allowed_tools is None or tool.name in allowed_for_server)
            ]
            all_tools.extend(selected)
            health[record["id"]] = {"ok": True, "count": len(selected)}
        except Exception as exc:  # a single server must not hide healthy servers
            health[record["id"]] = {"ok": False, "error": str(exc)}
    return all_tools, health


async def check_and_persist_mcp(repository: PlatformRepository, mcp_id: str) -> dict[str, Any]:
    record = await repository.get_mcp(mcp_id)
    if not record:
        raise KeyError("MCP Server 不存在")
    try:
        result = await discover_mcp(record)
        await repository.update_mcp_health(mcp_id, "healthy", None, result["tools"])
        return result
    except Exception as exc:
        await repository.update_mcp_health(mcp_id, "error", str(exc))
        raise


__all__ = ["check_and_persist_mcp", "discover_many", "discover_mcp", "mcp_target"]
