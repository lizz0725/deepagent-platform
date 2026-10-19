"""Versioned, lazy Deep Agent runtime cache."""

from __future__ import annotations

import asyncio
import base64
import hashlib
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from deepagents import SubAgent, create_deep_agent
from deepagents.backends import CompositeBackend, FilesystemBackend, StoreBackend
from deepagents.backends.utils import create_file_data
from deepagents.middleware.summarization import ContextSize, SummarizationMiddleware
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.store.base import BaseStore
from langchain.agents.middleware import AgentMiddleware
from langchain_core.messages import ToolMessage

from .agent_tools import (
    Context,
    MEMORY_DIR,
    MEMORY_PATHS,
    ThinkingModeMiddleware,
    add_numbers,
    ask_user,
    memory_namespace,
    move_file,
    project_status,
    render_ui,
)
from .model_factory import build_chat_model
from .mcp_registry import discover_many
from .platform_config import BUILTIN_TOOL_KEYS, AgentConfig, ToolPolicy, runtime_summary_config
from .platform_repository import PlatformRepository
from .read_only_backend import ReadOnlyBackend


@dataclass
class AgentHandle:
    agent_id: str
    version: int
    runtime_key: str
    agent: Any
    health: dict[str, Any]


def _mcp_capability_notice(tools: list[Any]) -> str:
    """Describe the MCP tools actually attached to this user's runtime."""
    names = ", ".join(sorted({tool.name for tool in tools}))
    if names:
        return (
            f"当前会话已装载并授权的 MCP 工具：{names}。这些工具由服务端直接注入，"
            "不会作为文件出现在工作区；找不到 .mcp.json 或项目源码不能证明没有 MCP。"
            "用户问你是否有 MCP 或联网工具时，以当前工具清单回答，勿沿用旧对话或记忆中的能力判断。"
            "若用户要求验证实际服务是否可用，再调用相应工具。"
        )
    return (
        "当前会话未装载 MCP 工具。MCP 由服务端注入，不能通过搜索工作区中的 .mcp.json "
        "判断配置是否存在。"
    )


class MessageTimestampMiddleware(AgentMiddleware):
    """Timestamp new messages without inventing dates for checkpoint history."""

    def _stamp_latest(self, state, message_type):
        messages = state.get("messages", [])
        if not messages or messages[-1].type != message_type:
            return None
        message = messages[-1]
        if message.additional_kwargs.get("created_at"):
            return None
        stamped = message.model_copy(update={"additional_kwargs": {
            **message.additional_kwargs,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }})
        return {"messages": [stamped]}

    def before_agent(self, state, runtime):
        return self._stamp_latest(state, "human")

    async def abefore_agent(self, state, runtime):
        return self.before_agent(state, runtime)

    def after_model(self, state, runtime):
        return self._stamp_latest(state, "ai")

    async def aafter_model(self, state, runtime):
        return self.after_model(state, runtime)


class CapabilityAuthorizationMiddleware(AgentMiddleware):
    """Hide unauthorized tools from the model and reject direct tool-call bypasses."""

    def __init__(self, allowed_tools: set[str]) -> None:
        self.allowed_tools = frozenset(allowed_tools)

    def wrap_model_call(self, request, handler):
        return handler(request.override(
            tools=[tool for tool in (request.tools or []) if tool.name in self.allowed_tools]
        ))

    async def awrap_model_call(self, request, handler):
        return await handler(request.override(
            tools=[tool for tool in (request.tools or []) if tool.name in self.allowed_tools]
        ))

    def wrap_tool_call(self, request, handler):
        return self._authorize(request, handler)

    async def awrap_tool_call(self, request, handler):
        if request.tool_call["name"] in self.allowed_tools:
            return await handler(request)
        return ToolMessage(
            content="当前智能体未启用此工具，请在智能体配置中调整工具策略。",
            tool_call_id=request.tool_call["id"],
            status="error",
        )

    def _authorize(self, request, handler):
        if request.tool_call["name"] in self.allowed_tools:
            return handler(request)
        return ToolMessage(
            content="当前智能体未启用此工具，请在智能体配置中调整工具策略。",
            tool_call_id=request.tool_call["id"],
            status="error",
        )


class AgentRuntimeManager:
    def __init__(
        self,
        repository: PlatformRepository,
        *,
        checkpointer: BaseCheckpointSaver,
        store: BaseStore,
        project_root: Path,
    ) -> None:
        self.repository = repository
        self.checkpointer = checkpointer
        self.store = store
        self.project_root = project_root.resolve()
        self.workspace_root = (self.project_root / ".deepagent-workspaces").resolve()
        self._cache: dict[str, AgentHandle] = {}
        self._lock = asyncio.Lock()

    def workspace_for_user(self, user_id: str) -> Path:
        """Return the isolated on-disk workspace for one authenticated user."""
        if not user_id or "/" in user_id or "\\" in user_id or user_id in {".", ".."}:
            raise ValueError("用户 workspace 标识无效")
        workspace = (self.workspace_root / user_id).resolve()
        try:
            workspace.relative_to(self.workspace_root)
        except ValueError as exc:
            raise ValueError("用户 workspace 路径越界") from exc
        workspace.mkdir(parents=True, exist_ok=True, mode=0o700)
        # ``mkdir(mode=...)`` does not tighten permissions for an existing
        # directory.  Enforce the same per-user boundary after upgrades too.
        workspace.chmod(0o700)
        return workspace

    def invalidate(self, agent_id: str) -> None:
        """Drop all user-scoped versions of an agent after admin publication."""
        marker = f":{agent_id}:v"
        for key in list(self._cache):
            if marker in key:
                self._cache.pop(key, None)

    def invalidate_all(self) -> None:
        """Drop cached graphs after a globally managed resource changes.

        A Skill's enabled flag applies immediately to every agent which may
        reference it.  Rebuilding lazily is preferable to leaving an old graph
        with a now-disabled Skill mounted in its private backend.
        """
        self._cache.clear()

    async def get(
        self,
        agent_id: str,
        version: int | None = None,
        *,
        user_id: str,
        refresh: bool = False,
    ) -> AgentHandle:
        record = await self.repository.get_agent(agent_id, version, published_only=version is None)
        if not record:
            raise KeyError("智能体不存在或未发布")
        if not await self.repository.can_access_agent(user_id, agent_id):
            raise PermissionError("当前用户没有使用此智能体的权限")
        workspace = self.workspace_for_user(user_id)
        runtime_key = f"{user_id}:{agent_id}:v{record['version']}"
        if not refresh and runtime_key in self._cache:
            return self._cache[runtime_key]
        async with self._lock:
            if not refresh and runtime_key in self._cache:
                return self._cache[runtime_key]
            handle = await self._build(record, workspace, user_id=user_id)
            self._cache[runtime_key] = handle
            if version is None:
                # Keep old version handles alive for existing conversations;
                # only the pointer for future sessions moves forward.
                self._cache[f"current:{user_id}:{agent_id}"] = handle
            return handle

    async def refresh(self, agent_id: str, *, user_id: str) -> AgentHandle:
        return await self.get(agent_id, user_id=user_id, refresh=True)

    def _skill_source_files(self, root: Path) -> list[tuple[str, str, str]]:
        """Return safe, serializable files below one Skill root.

        The staged copy deliberately excludes symlinks.  The runtime exposes
        this copy—not the repository's ``skills/`` tree—so an enabled Skill
        cannot accidentally provide access to neighbouring files.
        """
        root = root.resolve()
        files: list[tuple[str, str, str]] = []
        for candidate in sorted(root.rglob("*")):
            if candidate.is_symlink() or not candidate.is_file():
                continue
            resolved = candidate.resolve()
            try:
                relative = resolved.relative_to(root)
            except ValueError as exc:
                raise ValueError(f"Skill 文件越界：{candidate}") from exc
            raw = resolved.read_bytes()
            try:
                content = raw.decode("utf-8")
                encoding = "utf-8"
            except UnicodeDecodeError:
                content = base64.b64encode(raw).decode("ascii")
                encoding = "base64"
            files.append((relative.as_posix(), content, encoding))
        return files

    async def _mount_enabled_skills(
        self,
        config: AgentConfig,
        record: dict[str, Any],
        *,
        user_id: str,
        authorized_skill_ids: set[str] | None = None,
    ) -> tuple[list[str], ReadOnlyBackend]:
        """Stage only this Agent's enabled Skills in a private read-only mount."""
        mounted: list[tuple[str, list[tuple[str, str, str]]]] = []
        used_names: set[str] = set()
        for skill_id in config.skill_ids:
            if authorized_skill_ids is not None and skill_id not in authorized_skill_ids:
                continue
            skill = await self.repository.get_skill(skill_id)
            if not skill or not skill["enabled"] or skill["validation_status"] != "valid":
                continue
            root = (self.project_root / skill["path"]).resolve()
            try:
                root.relative_to(self.project_root)
            except ValueError:
                continue
            if not root.is_dir():
                continue
            skill_name = root.name
            if skill_name in used_names:
                raise ValueError(f"已启用的 Skill 挂载路径冲突：{skill_name}")
            skill_files = self._skill_source_files(root)
            if not any(relative == "SKILL.md" for relative, _, _ in skill_files):
                continue
            used_names.add(skill_name)
            mounted.append((skill_name, skill_files))

        digest = hashlib.sha256()
        for skill_name, files in mounted:
            digest.update(skill_name.encode("utf-8"))
            for relative, content, encoding in files:
                digest.update(relative.encode("utf-8"))
                digest.update(encoding.encode("ascii"))
                digest.update(content.encode("utf-8"))
        namespace = (
            "mounted-skills",
            user_id,
            str(record["id"]),
            f"v{record['version']}",
            digest.hexdigest()[:20],
        )
        for skill_name, files in mounted:
            for relative, content, encoding in files:
                await self.store.aput(
                    namespace,
                    f"/{skill_name}/{relative}",
                    create_file_data(content, encoding=encoding),
                )
        backend = ReadOnlyBackend(
            StoreBackend(namespace=lambda _runtime: namespace, store=self.store)
        )
        return [f"/skills/{name}" for name, _ in mounted], backend

    async def _build(
        self,
        record: dict[str, Any],
        workspace: Path,
        *,
        user_id: str,
    ) -> AgentHandle:
        config = AgentConfig.model_validate(record["config"] | {"id": record["id"]})
        entitlements = await self.repository.effective_permissions(user_id)
        model_record = await self.repository.get_model(config.model_id)
        if not model_record or not model_record["enabled"]:
            raise RuntimeError("智能体引用的模型不存在或已禁用")
        mcp_records = []
        allowed_mcp_tools: dict[str, set[str]] = {}
        for mcp_id in config.mcp_ids:
            allowed_names = {
                tool_key for granted_mcp_id, tool_key in entitlements["mcp_tools"]
                if granted_mcp_id == mcp_id
            }
            if not allowed_names:
                continue
            mcp = await self.repository.get_mcp(mcp_id)
            if mcp and mcp["enabled"]:
                mcp_records.append(mcp)
                allowed_mcp_tools[mcp_id] = allowed_names
        mcp_tools, health = await discover_many(mcp_records, allowed_tools=allowed_mcp_tools)
        skill_paths, skills_backend = await self._mount_enabled_skills(
            config, record, user_id=user_id,
            authorized_skill_ids=entitlements["skill_ids"],
        )

        # Web agents always use a real filesystem backend rooted in the
        # authenticated user's private workspace. Durable memories stay in
        # PostgreSQL under the authenticated user's
        # namespace.  Skills are copied into a per-user/per-agent read-only
        # mount, so disabled or unselected Skills never appear under /skills/.
        default_backend = FilesystemBackend(root_dir=workspace, virtual_mode=True)
        backend = CompositeBackend(
            default=default_backend,
            routes={
                MEMORY_DIR: StoreBackend(namespace=memory_namespace, store=self.store),
                "/skills/": skills_backend,
            },
        )
        model = build_chat_model(model_record)
        policies = {name: (value if isinstance(value, ToolPolicy) else ToolPolicy.model_validate(value)) for name, value in config.tool_policies.items()}
        agent_enabled = lambda name: policies.get(name, ToolPolicy()).mode != "disabled"
        # Tool-call authorization uses names (the runtime protocol does not
        # retain a source identifier). Reserve built-in names so an MCP tool
        # cannot inherit a built-in grant—or shadow a built-in implementation.
        mcp_tools = [
            tool for tool in mcp_tools
            if tool.name not in BUILTIN_TOOL_KEYS and agent_enabled(tool.name)
        ]
        interrupt_on: dict[str, Any] = {}
        for name, policy in policies.items():
            interrupt_config = policy.interrupt_config()
            if interrupt_config is not None:
                interrupt_on[name] = interrupt_config

        summary_config = runtime_summary_config(config.summary)
        authorized_builtin_tools = {
            name for name in BUILTIN_TOOL_KEYS
            if agent_enabled(name)
        }
        allowed_tools = authorized_builtin_tools | {tool.name for tool in mcp_tools}
        middleware = [
            CapabilityAuthorizationMiddleware(allowed_tools),
            ThinkingModeMiddleware(),
            MessageTimestampMiddleware(),
        ]
        if summary_config.get("enabled", True):
            summary_kwargs: dict[str, Any] = {
                "model": model,
                "backend": backend,
                "trigger": summary_config["trigger"],
                "keep": tuple(summary_config["keep"]),
                "trim_tokens_to_summarize": summary_config.get("trim_tokens_to_summarize", 4_000),
            }
            summary_prompt = summary_config.get("summary_prompt") or ""
            if summary_prompt.strip():
                summary_kwargs["summary_prompt"] = summary_prompt
            truncate_args_settings = summary_config.get("truncate_args_settings")
            if truncate_args_settings:
                summary_kwargs["truncate_args_settings"] = truncate_args_settings
            middleware.insert(0, SummarizationMiddleware(**summary_kwargs))
        subagents: list[SubAgent] = []
        for spec in config.subagents:
            if spec.get("name") and spec.get("description") and spec.get("system_prompt"):
                subagents.append({
                    "name": spec["name"],
                    "description": spec["description"],
                    "system_prompt": spec["system_prompt"],
                })
        system_prompt = (
            "简单问候或闲聊（例如用户只说‘你好’）时，直接简短回复，不要调用文件系统、MCP、"
            "子智能体或其他工具，也不要为了确认环境而扫描项目。只有用户明确提出任务、需要查询或需要修改时，"
            "才执行相应工具。\n\n"
            "文件系统约束：普通文件位于当前用户的私有 Workspace，可按工具权限读写；/memories/ 是该用户"
            "持久记忆；/skills/ 只包含当前智能体已启用的 Skill，且始终只读。\n\n"
            f"{config.system_prompt}\n\n"
            f"{_mcp_capability_notice(mcp_tools)}"
        )
        agent = create_deep_agent(
            name=config.name,
            model=model,
            tools=[
                tool for key, tool in {
                    "ask_user": ask_user,
                    "render_ui": render_ui,
                    "project_status": project_status,
                    "add_numbers": add_numbers,
                    "move_file": move_file,
                }.items() if key in authorized_builtin_tools and agent_enabled(key)
            ] + mcp_tools,
            system_prompt=system_prompt,
            backend=backend,
            subagents=subagents,
            skills=skill_paths or None,
            memory=config.memory_paths or MEMORY_PATHS,
            middleware=middleware,
            interrupt_on=interrupt_on,
            context_schema=Context,
            checkpointer=self.checkpointer,
            store=self.store,
        )
        return AgentHandle(
            agent_id=record["id"],
            version=record["version"],
            runtime_key=f"{record['id']}:v{record['version']}",
            agent=agent,
            health={"mcp": health, "skills": len(skill_paths), "tools": len(mcp_tools)},
        )


__all__ = ["AgentHandle", "AgentRuntimeManager"]
