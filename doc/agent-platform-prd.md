# Agent Chat & Agent Configuration Platform PRD

> 状态：Draft Prototype PRD
>
> 日期：2026-09-23

## 1. 背景与目标

当前工程已经具备 Deep Agents 基础能力：DeepSeek 模型、LangChain MCP、PostgreSQL checkpointer/store、文件后端、Skill、子智能体、summary 和人工审批。现有 Web 端只维护单一 Agent，配置后台也只是把模型/MCP 信息存入数据库，启动时仍固定读取代码中的配置。

本期要把它演进为一个“多智能体运行平台”原型：

1. 用户在 Chat 端新建会话时选择智能体。
2. 会话建立后固定 `agent_id`，不允许中途换 Agent。
3. 管理员可维护 Agent、模型、MCP Server、Skill 资源。
4. Agent 配置以数据库中的声明式 JSON 保存，运行时转换为 `create_deep_agent` 参数。
5. Agent 实例按配置版本缓存；显式刷新后才读取最新版本。

## 2. 用户与核心场景

### 2.1 开发者使用 Chat

- 进入 Chat，点击“新建会话”。
- 先看到智能体卡片：名称、用途、模型、能力标签、最近更新时间、可用状态。
- 选择一个智能体后进入空会话；此时可以重新选择。
- 发送第一条消息后，服务端创建会话并记录 `agent_id` 与 `config_version`；UI 显示锁定横幅。
- 后续对话继续使用同一个 Agent 实例/配置版本。
- Agent 调用危险工具时，沿用现有审批卡，支持允许、编辑参数、拒绝。
- 管理员更新了 Agent 后，当前会话不自动漂移；用户可在会话菜单执行“刷新智能体配置”，刷新只对下一次新建会话生效，当前会话显示“已固定旧版本”。

### 2.2 管理员维护智能体

- 从智能体列表查看启用/禁用状态、绑定模型、MCP 数、Skill 数、配置版本。
- 新增/编辑使用同一个分区表单：基础信息、模型、文件后端、MCP、summary、Skill、工具权限、高级设置。
- 保存前校验引用资源均存在且启用；模型与 MCP 可执行单独验证。
- 启用/禁用是可逆操作；删除前检查是否被会话或其他 Agent 引用。

### 2.3 管理员维护资源

- 模型：选择内置供应商或自定义供应商，保存 API Key 引用、Base URL、默认参数；点击“加载模型”探测模型 ID；详情页可做连通性和余额查询。
- MCP：保存名称、URL、传输方式、超时；详情页发现工具、查看工具 schema 并执行验证调用（验证默认只调用无副作用的发现接口）。
- Skill：上传 zip 或粘贴 `SKILL.md`，展示 description、触发条件、主要工作、文件列表、版本和校验状态。

## 3. 页面与信息架构

### Chat 入口

- 会话侧栏：新建、历史会话、当前用户。
- 新建会话弹窗：智能体搜索、筛选（coding/research/review）、卡片选择。
- 对话头部：Agent 图标、名称、模型、`vN` 配置版本、刷新配置入口。
- 消息区：用户/Agent 气泡、reasoning 折叠、工具轨迹、summary marker、question card、approval card。
- Composer：消息输入、停止生成。

### 配置后台入口

- 概览：资源总量、待验证、最近更新、缓存刷新提示。
- 智能体：卡片列表、新增/编辑表单。
- 模型：卡片列表、新增/编辑/详情、连通性/余额。
- MCP：卡片列表、新增/编辑/详情、工具发现/验证。
- Skill：卡片列表、新增/上传/详情。

## 4. Agent 配置模型

### 4.1 设计原则

数据库保存“声明式配置”，不保存 ChatModel、Tool、Backend、Store 等运行时 Python 对象。运行时由工厂完成：

```text
AgentConfig JSON
  → resolve model by model_id
  → resolve enabled MCP tools by mcp_server_ids
  → resolve skills to safe filesystem/store paths
  → build backend policy
  → translate tool_policies to interrupt_on / HumanInTheLoopMiddleware
  → create_deep_agent(...)
  → cache (agent_id, config_version)
```

### 4.2 推荐 AgentConfig

```json
{
  "id": "agent-code-reviewer",
  "name": "代码审查员",
  "slug": "code-reviewer",
  "description": "审查代码正确性、安全性和可维护性",
  "icon": {"type": "emoji", "value": "🔍"},
  "status": "published",
  "config_version": 7,
  "model": {
    "model_id": "model-deepseek-chat",
    "temperature": 0,
    "max_tokens": null,
    "timeout_ms": 120000,
    "max_retries": 2,
    "extra_body": {}
  },
  "system_prompt": "你是一个严谨的代码审查智能体……",
  "backend": {
    "type": "composite",
    "project": {"type": "filesystem", "virtual_mode": true},
    "memory": {"type": "store", "namespace_template": ["{user_id}", "memories"]}
  },
  "mcp_servers": [
    {"mcp_id": "mcp-langchain-docs", "enabled": true, "tool_allowlist": ["search", "fetch"]}
  ],
  "skills": [
    {"skill_id": "skill-code-review", "enabled": true, "mount_path": "/skills/code-review"}
  ],
  "summarization": {
    "enabled": true,
    "triggers": [
      {"kind": "tokens", "value": 800000}
    ],
    "keep": {"kind": "messages", "value": 20},
    "trim_tokens_to_summarize": 4000,
    "prompt": "请把历史对话压缩成可继续工作的中文摘要……"
  },
  "tool_policies": {
    "read_file": false,
    "grep": false,
    "write_file": {"allowed_decisions": ["approve", "edit", "reject"]},
    "delete": {"allowed_decisions": ["approve", "reject"]},
    "move_file": true
  },
  "subagents": [],
  "metadata": {"tags": ["coding", "review"]}
}
```

### 4.3 工具策略语义

| UI 选项 | 存储值 | 运行时语义 |
|---|---|---|
| 自动放行 | `false` | 不插入人工中断 |
| 需人工审核 | `true` | 使用默认审批决策，至少 approve/reject |
| 可编辑后执行 | `{allowed_decisions:["approve","edit","reject"]}` | 允许用户修改工具参数后继续 |
| 仅允许/拒绝 | `{allowed_decisions:["approve","reject"]}` | 不允许编辑参数 |
| 禁用工具 | 不放入 tools / allowlist | Agent 不可见该工具 |

`interrupt_on` 与 `HumanInTheLoopMiddleware` 均要求 checkpointer 和稳定 `thread_id`；恢复必须使用 `Command(resume=...)`。因此工具审批决策只能在同一会话线程中恢复，不能用新的线程模拟继续。

## 5. Chat 运行时方案

### 5.1 会话绑定

新增 `app_conversations` 字段：

```text
thread_id
user_id
agent_id
agent_config_version
title
status
created_at
updated_at
```

创建会话时只保存候选 `agent_id`；首条消息提交时完成绑定。若用户没有发送消息，可以重新选择；绑定后后端拒绝任何不同 `agent_id` 的请求。

### 5.2 缓存

建议使用进程内 LRU + PostgreSQL 配置版本：

```text
cache key = (agent_id, config_version)
cache value = compiled deep agent + resolved resource fingerprints
```

- `get_agent(agent_id)`：读取当前 published 配置版本，命中则复用。
- `refresh_agent(agent_id)`：绕过缓存读取 DB，校验资源，创建新实例，成功后原子替换。
- `agent_id + old config_version` 的进行中会话仍使用旧实例；如果旧资源已禁用，策略必须在后台明确配置为“继续运行”或“阻断并提示”。
- 多进程部署时，缓存失效通过 PostgreSQL `NOTIFY`/Redis 事件广播；原型阶段可先用显式刷新接口。

### 5.3 API 草案

```text
GET  /api/agents?status=published
GET  /api/agents/{agent_id}
POST /api/conversations              {agent_id, title}
POST /api/chat                       {thread_id, message}
POST /api/chat/resume                {thread_id, decisions}
POST /api/agents/{agent_id}/refresh

GET  /api/admin/agents
POST /api/admin/agents
PATCH /api/admin/agents/{agent_id}
POST /api/admin/agents/{agent_id}/enable
POST /api/admin/agents/{agent_id}/disable

GET/POST /api/admin/models
POST     /api/admin/models/{model_id}/load-models
POST     /api/admin/models/{model_id}/test
POST     /api/admin/models/{model_id}/balance

GET/POST /api/admin/mcp
POST     /api/admin/mcp/{mcp_id}/discover
POST     /api/admin/mcp/{mcp_id}/verify

GET/POST /api/admin/skills
POST     /api/admin/skills/upload
```

## 6. 模型模块补充字段

除供应商、API Key、Base URL、模型 ID 外，表单应补充：

- 显示名称、供应商类型、协议类型（OpenAI-compatible / 原生 SDK）。
- API Key 引用，不回显明文；可选组织/项目 ID。
- 默认 temperature、top_p、max_tokens、timeout、max_retries。
- 是否支持 tool calling、streaming、reasoning；能力由测试结果覆盖人工声明。
- 余额查询方式、余额接口 URL 或“不可用”状态。
- 启用状态、默认模型标记、最后验证时间和错误摘要。

API Key 应在生产环境存 secrets manager；数据库只保存 `api_key_ref`。

## 7. MCP 模块补充字段

- `transport`: `streamable_http`（推荐）或 `stdio`；用户输入的 studio 应在 UI 纠正为 stdio。
- `server_url` / `command` / `args`：根据 transport 互斥显示。
- request timeout、connect timeout、重试次数、headers 引用。
- 工具 allowlist/denylist、是否允许在 Agent 中自动发现。
- 最近一次发现的 tool schema、发现时间、验证结果。

验证操作只做连接与工具列表发现；带副作用的真实工具调用必须在明确的测试沙箱和人工确认下执行。

## 8. Skill 模块

Skill 目录必须包含合法 `SKILL.md` frontmatter。数据库保存元数据和版本，文件存储保存 zip 解包后的只读目录：

```text
skill_id, name, description, version, status, storage_uri,
checksum, triggers, file_manifest, created_at, updated_at
```

详情页结构：简介 → 触发条件 → 主要工作 → 使用约束 → 文件清单 → 版本与校验。上传后执行 zip 路径穿越检查、大小限制、frontmatter 校验、重复 Skill 名称检查和可选恶意文件扫描。

## 9. 非功能需求

- 安全：敏感凭证不回显；所有资源 API 做管理员鉴权；MCP URL/headers 做 SSRF 与秘密泄漏防护。
- 一致性：Agent 发布时生成不可变 `config_version`；更新采用乐观锁，避免后台覆盖。
- 可观测：记录 agent_id、config_version、model_id、mcp_id、skill_id、tool policy 和 trace/run id。
- 可回滚：保留最近 N 个版本；刷新失败不替换当前缓存。
- 可测试：对 AgentConfig → runtime kwargs 做纯函数单测；对缓存命中、刷新、会话锁定、HITL resume 做集成测试。

## 10. 验收标准

### P0

- 新建会话必须选择一个启用智能体。
- 首条消息发送后，前端显示锁定 Agent；后端拒绝更换 Agent。
- Agent 配置能够从 DB 解析为模型、backend、MCP tools、skills、summary 和 tool policies。
- HITL 中断后能用同一 `thread_id` 恢复，并支持 approve/reject/edit。
- Agent 缓存命中、显式刷新和旧会话版本隔离可被测试验证。

### P1

- 模型列表、加载模型、连通性测试、余额查询。
- MCP 工具发现与验证。
- Skill zip/Markdown 创建、校验和详情预览。
- Agent 启用/禁用、删除引用保护、版本历史。

## 11. 原型范围

可点击原型位于 [`prototype/index.html`](../prototype/index.html)，覆盖：

- Chat 新建会话选择智能体与绑定锁定。
- Agent、Model、MCP、Skill 列表卡片。
- Agent 新增/编辑表单。
- 模型详情验证/余额状态。
- MCP 工具发现状态。
- Skill 详情结构。

## 12. 参考资料

- [Deep Agents overview](https://docs.langchain.com/oss/python/deepagents/overview)
- [LangGraph human-in-the-loop](https://docs.langchain.com/oss/python/langgraph/interrupts)
- [LangChain middleware](https://docs.langchain.com/oss/python/langchain/middleware)
- [Managed Deep Agents agent schema](https://docs.langchain.com/langsmith/managed-deep-agents-api/agents/get-agent)
