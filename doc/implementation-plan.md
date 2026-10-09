# Deep Agent 平台实现计划

更新时间：2026-09-24

## 目标

把当前 demo 升级成真正可运行的双入口平台：

1. 用户 Chat：创建会话时选择智能体；首条消息提交后才创建并绑定到 `agent_id + config_version`，后续不可切换；手动刷新只影响后续新会话。
2. 管理后台：管理智能体、模型、MCP Server、Skill，并将已发布配置转换为 `create_deep_agent()` 的运行时参数。
3. 运行时：使用 LangGraph PostgreSQL checkpointer/store 持久化会话和长期记忆；使用 Deep Agents 的 skills、backend、subagents、summarization、HITL；使用官方 LangChain MCP 适配器动态加载 MCP 工具。

## 已确认的技术约束

- 后端继续使用 FastAPI + PostgreSQL。
- Agent 必须由声明式 DB 配置构建，禁止把 Python 对象直接序列化进数据库。
- 会话必须保存 `agent_id`、`agent_version`、`runtime_key`，并使用同一 `thread_id` 恢复 LangGraph 状态。
- API Key 只保存 `secret_ref`，运行时从环境变量/服务端 secret provider 读取，前端不回显明文。
- Agent 构建使用真实的 `create_deep_agent()`；MCP 使用 `langchain.mcp.MCPAdapter`；中断恢复使用 LangGraph `Command`。
- Web Server 不使用 `FilesystemBackend` 访问宿主机任意路径；Agent 工作区使用项目内受限后端。
- 所有修改仅允许发生在当前项目目录。

## 交付阶段

### Phase 1：运行时基础

- [x] 抽离平台配置模型、数据库仓储、Agent Runtime Manager。
- [x] 增加智能体/模型/MCP/Skill 表及兼容迁移和默认种子。
- [x] 实现 `agent_id + version` 缓存与按需构建。
- [x] 为 MCP 配置做工具发现和失败状态记录。
- [x] 为 Skill ZIP/Markdown 做安全校验、版本化和受限落盘。

### Phase 2：Chat 端

- [x] 新会话先选择启用中的智能体。
- [x] 创建会话时绑定智能体和版本。
- [x] 已绑定会话展示锁定状态，不允许切换。
- [x] 支持手动刷新 Agent 缓存，并明确“只影响新会话”。
- [x] 补齐会话恢复、空列表、配置失效、发送失败、HITL 审批/提问状态。

### Phase 3：管理后台

- [x] React + TypeScript + Vite 前端构建链。
- [x] 智能体列表、启用/禁用、草稿/发布、版本冲突提示。
- [x] 智能体卡片表单：模型、系统提示词、backend、MCP、Skill、summary、工具策略、子智能体声明。
- [x] 模型表单、模型加载、连接测试、余额查询能力状态。
- [x] MCP 表单、工具发现入口、超时和错误详情。
- [x] Skill ZIP 上传、Markdown 创建、详情、触发条件、版本和校验状态。

### Phase 4：验证与收敛

- [x] Python 编译、API 合约烟测。
- [x] 前端 typecheck/build。
- [x] 启动 PostgreSQL，执行迁移并验证版本快照、资源仓储和 API 合约。
- [ ] 配置真实模型 secret 后执行一次端到端 Agent 构建与流式调用（当前环境未配置模型 API Key）。
- [x] 浏览器验证 Chat 锁定、刷新、后台表单和资源详情状态。
- [x] 记录实现缺口和后续生产化事项。

## 首版验收标准

- [x] 未选择智能体时不能创建首条消息。
- [x] 同一个会话的第二次请求不能携带不同 `agent_id`。
- [x] 修改智能体后版本递增；旧会话继续使用旧版本，新会话使用新版本。
- [x] Agent 运行时包含真实 `create_deep_agent`、skill 加载、MCP 工具、HITL 和 LangGraph 持久化。
- [ ] 发布前对 MCP 健康状态做强制门禁（当前首版已提供发现/状态提示，默认种子保留可启动体验）。
- [x] 前端不出现 API Key 明文。
- [x] 失败状态都提供可理解的恢复动作。

## 首版后续生产化清单

- 为 MCP URL、headers 和 stdio command 增加 SSRF、凭证泄漏与管理员 allowlist 防护。
- 增加真正的单工具无副作用验证与发布门禁；当前 UI 已有发现入口。
- 增加资源删除/回滚、审计日志、发布审批和数据库迁移版本管理。
- 为 `create_deep_agent`、会话锁定、HITL resume、ZIP 安全校验补充自动化测试。
- 完成 `edit_approval` 的结构化编辑面板，并覆盖 `Command(resume={"decisions": [...]})` 的恢复协议。
