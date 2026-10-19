"""Declarative configuration models for the Agent Platform.

The database stores these models as JSON-compatible data. Runtime objects such
as chat models, MCP clients and Deep Agent graphs are created only by the
runtime factory, never deserialized from user input.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


# Context compaction is intentionally delayed to preserve provider prompt
# caches. The configured model has a 1M-token context window, so compact at
# 80% of that capacity and use tokens as the only trigger dimension.
DEFAULT_SUMMARY_TRIGGER = [["tokens", 800_000]]
DEFAULT_SUMMARY_KEEP = ["messages", 20]
DEFAULT_SUMMARY_TRIM_TOKENS = 4_000
DEFAULT_SUMMARY_PROMPT = ""

# Agents created before this policy change persisted these values in JSONB.
# Treat that exact legacy configuration as an old default at runtime so an
# existing published agent does not need to be edited manually.
LEGACY_SUMMARY_TRIGGER = [["tokens", 12_000], ["messages", 25]]
LEGACY_SUMMARY_KEEP = ["messages", 10]


class SummaryConfig(BaseModel):
    """Serializable configuration for Deep Agents' summarization middleware."""

    model_config = ConfigDict(extra="allow")

    enabled: bool = True
    # A list means OR semantics in Deep Agents. A dict is also accepted by
    # the runtime for callers that need AND semantics.
    trigger: Any = Field(default_factory=lambda: [item[:] for item in DEFAULT_SUMMARY_TRIGGER])
    keep: list[Any] = Field(default_factory=lambda: DEFAULT_SUMMARY_KEEP[:])
    trim_tokens_to_summarize: int | None = Field(default=DEFAULT_SUMMARY_TRIM_TOKENS, ge=1)
    summary_prompt: str = DEFAULT_SUMMARY_PROMPT
    truncate_args_settings: dict[str, Any] | None = None


def effective_summary_config(summary: SummaryConfig | dict[str, Any] | None) -> dict[str, Any]:
    """Return summary settings, migrating the original built-in defaults."""
    configured = (
        summary.model_dump(mode="json")
        if isinstance(summary, SummaryConfig)
        else dict(summary or {})
    )
    trigger = configured.get("trigger")
    keep = configured.get("keep")
    trim = configured.get("trim_tokens_to_summarize", DEFAULT_SUMMARY_TRIM_TOKENS)
    is_legacy_default = (
        trigger == LEGACY_SUMMARY_TRIGGER
        and keep == LEGACY_SUMMARY_KEEP
        and trim == DEFAULT_SUMMARY_TRIM_TOKENS
    )
    if not configured or is_legacy_default:
        return {
            "trigger": [item[:] for item in DEFAULT_SUMMARY_TRIGGER],
            "keep": DEFAULT_SUMMARY_KEEP[:],
            "trim_tokens_to_summarize": DEFAULT_SUMMARY_TRIM_TOKENS,
            "summary_prompt": DEFAULT_SUMMARY_PROMPT,
            "truncate_args_settings": None,
        }
    return {
        "enabled": configured.get("enabled", True),
        "trigger": configured.get("trigger", [item[:] for item in DEFAULT_SUMMARY_TRIGGER]),
        "keep": configured.get("keep", DEFAULT_SUMMARY_KEEP[:]),
        "trim_tokens_to_summarize": configured.get(
            "trim_tokens_to_summarize", DEFAULT_SUMMARY_TRIM_TOKENS
        ),
        "summary_prompt": configured.get("summary_prompt", DEFAULT_SUMMARY_PROMPT),
        "truncate_args_settings": configured.get("truncate_args_settings"),
    }


def _normalize_context_size(value: Any) -> Any:
    """Convert JSON arrays like ``[\"tokens\", 800000]`` to runtime tuples."""
    if isinstance(value, list) and len(value) == 2 and value[0] in {
        "fraction",
        "tokens",
        "messages",
    }:
        return (value[0], value[1])
    return value


def _normalize_trigger(value: Any) -> Any:
    """Normalize the JSON representation accepted by the admin UI."""
    value = _normalize_context_size(value)
    if isinstance(value, list):
        return [_normalize_context_size(item) for item in value]
    return value


def runtime_summary_config(summary: SummaryConfig | dict[str, Any] | None) -> dict[str, Any]:
    """Return summary settings in the tuple-based format Deep Agents expects.

    PostgreSQL JSONB and the browser can only persist arrays, while the current
    Deep Agents middleware distinguishes a ContextSize tuple from a list. Keep
    the persisted contract JSON-friendly and normalize only at construction.
    """
    configured = effective_summary_config(summary)
    configured["trigger"] = _normalize_trigger(configured["trigger"])
    configured["keep"] = _normalize_context_size(configured["keep"])
    truncate_args_settings = configured.get("truncate_args_settings")
    if isinstance(truncate_args_settings, dict):
        truncate = dict(truncate_args_settings)
        if "trigger" in truncate:
            truncate["trigger"] = _normalize_context_size(truncate["trigger"])
        if "keep" in truncate:
            truncate["keep"] = _normalize_context_size(truncate["keep"])
        configured["truncate_args_settings"] = truncate
    return configured


Decision = Literal["approve", "edit", "reject"]
ToolMode = Literal["auto", "approval", "edit_approval", "disabled"]
AgentStatus = Literal["draft", "published", "disabled", "archived"]


class ToolPolicy(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: ToolMode = "auto"
    allowed_decisions: list[Decision] = Field(
        default_factory=lambda: ["approve", "edit", "reject"]
    )

    @field_validator("allowed_decisions")
    @classmethod
    def unique_decisions(cls, value: list[Decision]) -> list[Decision]:
        return list(dict.fromkeys(value))

    def interrupt_config(self) -> bool | dict[str, Any] | None:
        if self.mode == "auto":
            return None
        if self.mode == "disabled":
            # The factory turns disabled custom/MCP tools into an unavailable
            # tool. Built-in filesystem permissions are handled separately.
            return None
        decisions = self.allowed_decisions or ["approve", "reject"]
        return {"allowed_decisions": decisions}


def default_agent_tool_policies() -> dict[str, dict[str, Any]]:
    """Agent-owned defaults for built-in tools; risky operations require approval."""
    guarded = {"write_file", "edit_file", "delete", "move_file"}
    return {
        item["key"]: {
            "mode": (
                "disabled" if item["key"] == "execute"
                else "approval" if item["key"] in guarded
                else "auto"
            )
        }
        for item in BUILTIN_TOOL_CATALOG
    }


class ModelConfig(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str | None = None
    provider: str
    model_name: str = Field(min_length=1, max_length=200)
    display_name: str = Field(min_length=1, max_length=200)
    base_url: str | None = None
    api_key_ref: str | None = None
    config: dict[str, Any] = Field(default_factory=dict)
    enabled: bool = True


class McpConfig(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str | None = None
    name: str
    transport: Literal["http", "streamhttp", "sse", "stdio"] = "http"
    endpoint: str | None = None
    command: str | None = None
    args: list[str] = Field(default_factory=list)
    timeout_ms: int = Field(default=30_000, ge=1_000, le=300_000)
    headers: dict[str, str] = Field(default_factory=dict)
    # Discovery stores tool metadata here; older records may use boolean switches.
    tools: dict[str, dict[str, Any] | bool] = Field(default_factory=dict)
    enabled: bool = True

    @property
    def normalized_transport(self) -> str:
        return "http" if self.transport == "streamhttp" else self.transport


class SkillConfig(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str | None = None
    name: str
    path: str
    description: str = ""
    trigger: str = ""
    version: str = "1.0.0"
    content_hash: str | None = None
    validation_status: Literal["unknown", "valid", "invalid"] = "unknown"
    enabled: bool = True


class AgentConfig(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str | None = None
    name: str
    icon: str = "✦"
    description: str = ""
    system_prompt: str
    model_id: str
    backend: dict[str, Any] = Field(
        default_factory=lambda: {"type": "project", "virtual_mode": True}
    )
    mcp_ids: list[str] = Field(default_factory=list)
    skill_ids: list[str] = Field(default_factory=list)
    summary: SummaryConfig = Field(default_factory=SummaryConfig)
    tool_policies: dict[str, ToolPolicy] = Field(default_factory=default_agent_tool_policies)
    subagents: list[dict[str, Any]] = Field(default_factory=list)
    memory_paths: list[str] = Field(default_factory=list)

    @field_validator("tool_policies", mode="before")
    @classmethod
    def include_agent_tool_defaults(cls, value: Any) -> dict[str, Any]:
        # Upgrade older/partial Agent configs without consulting user grants.
        # Explicit per-Agent modes always win, including `disabled`.
        return {**default_agent_tool_policies(), **(value or {})}

    @field_validator("memory_paths")
    @classmethod
    def memory_paths_stay_in_managed_namespace(cls, paths: list[str]) -> list[str]:
        """Keep durable memory separate from the writable user workspace."""
        normalized: list[str] = []
        for path in paths:
            value = path.strip()
            if not value:
                continue
            if not value.startswith("/memories/"):
                raise ValueError("长期记忆路径必须位于 /memories/ 命名空间内")
            if value not in normalized:
                normalized.append(value)
        return normalized


class AgentWriteRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    icon: str = Field(default="✦", max_length=8)
    description: str = Field(default="", max_length=500)
    system_prompt: str = Field(min_length=1, max_length=50_000)
    model_id: str
    backend: dict[str, Any] = Field(default_factory=dict)
    mcp_ids: list[str] = Field(default_factory=list)
    skill_ids: list[str] = Field(default_factory=list)
    summary: SummaryConfig = Field(default_factory=SummaryConfig)
    tool_policies: dict[str, ToolPolicy] = Field(default_factory=default_agent_tool_policies)
    subagents: list[dict[str, Any]] = Field(default_factory=list)
    memory_paths: list[str] = Field(default_factory=list)
    access_mode: Literal["public", "restricted"] = "public"
    expected_version: int | None = None

    def to_config(self, agent_id: str | None = None) -> AgentConfig:
        return AgentConfig(
            id=agent_id,
            name=self.name,
            icon=self.icon,
            description=self.description,
            system_prompt=self.system_prompt,
            model_id=self.model_id,
            backend=self.backend or {"type": "project", "virtual_mode": True},
            mcp_ids=self.mcp_ids,
            skill_ids=self.skill_ids,
            summary=self.summary,
            tool_policies=self.tool_policies,
            subagents=self.subagents,
            memory_paths=self.memory_paths,
        )


BUILTIN_TOOL_CATALOG = (
    {"key": "ls", "label": "列出目录", "description": "查看工作区中的文件和子目录。"},
    {"key": "read_file", "label": "读取文件", "description": "读取工作区内文件内容。"},
    {"key": "write_file", "label": "写入文件", "description": "在工作区中创建或覆盖文件。"},
    {"key": "edit_file", "label": "编辑文件", "description": "按指定内容修改工作区文件。"},
    {"key": "delete", "label": "删除文件", "description": "删除工作区内指定文件或目录。"},
    {"key": "glob", "label": "文件名搜索", "description": "按路径模式查找工作区文件。"},
    {"key": "grep", "label": "内容搜索", "description": "在工作区文件中搜索文本。"},
    {"key": "execute", "label": "执行命令", "description": "在受限工作区环境中运行命令。"},
    {"key": "task", "label": "调用子智能体", "description": "委派适合并行处理的子任务。"},
    {"key": "ask_user", "label": "向用户提问", "description": "暂停当前任务并请求用户补充信息。"},
    {"key": "render_ui", "label": "渲染动态卡片", "description": "向对话中呈现结构化交互卡片。"},
    {"key": "project_status", "label": "查看项目状态", "description": "读取当前工作区项目状态信息。"},
    {"key": "add_numbers", "label": "两数相加", "description": "对两个数值执行加法计算。"},
    {"key": "move_file", "label": "移动文件", "description": "在工作区内移动或重命名文件。"},
)
BUILTIN_TOOL_KEYS = frozenset(item["key"] for item in BUILTIN_TOOL_CATALOG)


def public_agent(record: dict[str, Any]) -> dict[str, Any]:
    """Return a safe list/detail representation without secrets."""
    config = record.get("config") or {}
    return {
        "id": str(record["id"]),
        "name": record.get("name") or config.get("name", "未命名智能体"),
        "icon": record.get("icon") or config.get("icon", "✦"),
        "description": record.get("description") or config.get("description", ""),
        "status": record.get("status", "draft"),
        "version": record.get("version", 1),
        "model_id": record.get("model_id") or config.get("model_id"),
        "mcp_ids": config.get("mcp_ids", []),
        "skill_ids": config.get("skill_ids", []),
        "updated_at": record.get("updated_at"),
        "published_at": record.get("published_at"),
    }


__all__ = [
    "AgentConfig",
    "AgentStatus",
    "AgentWriteRequest",
    "Decision",
    "McpConfig",
    "ModelConfig",
    "SkillConfig",
    "SummaryConfig",
    "ToolPolicy",
    "effective_summary_config",
    "public_agent",
    "runtime_summary_config",
]
