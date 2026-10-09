# Deep Agent Demo

一个使用国内 DeepSeek 模型、Deep Agents 本地工具和 LangChain 远程 MCP 的最小示例。
模型初始化集中在 `models.py`，流式控制台封装在 `streaming.py`，其他模块可以直接 import 使用。

## 初始化

```bash
uv venv .venv --python python3
uv pip install --python .venv/bin/python -r requirements.txt
```

启动 PostgreSQL（Docker）：

```bash
docker compose up -d postgres
# 查看状态
docker compose ps
# 停止服务（数据仍保留在 Docker volume）
docker compose down
```

默认连接地址是 `postgresql://deepagent:deepagent@localhost:5432/deepagent`。
也可以在 `.env` 中通过 `POSTGRES_URI` 覆盖。

在 `.env` 中填写：

```dotenv
DEEPSEEK_API_KEY=你的真实DeepSeek_API_Key
DEEPSEEK_MODEL=deepseek-chat
```

## 运行远程 MCP 连通性测试

不需要 DeepSeek key：

```bash
.venv/bin/python -m deepagent_app.cli --mcp-only
```

## 运行 Web 对话页面

先安装新增依赖并确保 PostgreSQL 已启动：

```bash
uv pip install --python .venv/bin/python -r requirements.txt
docker compose up -d postgres
cd frontend && npm install && npm run build && cd ..
scripts/web-service.sh start
```

后续统一通过 `scripts/web-service.sh` 管理 Web 服务：`start`、`stop`、`restart`、`status`；查看日志使用 `scripts/web-service.sh logs`，持续跟踪使用 `scripts/web-service.sh logs -f`。脚本只会停止自己 PID 文件登记且命令行匹配的服务，不会强行终止其他占用端口的进程。日志和 PID 文件保存在被 Git 忽略的 `.runtime/` 目录中。

打开 <http://127.0.0.1:8000> 进入用户 Chat；打开 <http://127.0.0.1:8000/admin> 进入智能体配置后台。Chat 新建会话时必须先选择一个已发布 Agent，创建后会绑定 `agent_id + agent_version + runtime_key`，整个会话不可切换；“刷新运行时”只影响后续新会话。模型 API Key 在模型创建页面输入并由服务端加密保存，只有兼容旧配置时才需要 `env:变量名`；本地服务会自动生成 `.runtime/model-secret.key`，生产环境建议通过 `DEEPAGENT_MODEL_SECRET_KEY` 提供稳定的加密主密钥。调用需要审批的工具时，前端会展示批准/拒绝或补充信息卡片，并通过 LangGraph `Command(resume=...)` 继续同一个 `thread_id`。

聊天页使用 React 与官方 `@ag-ui/client`，直接通过 AG-UI 协议连接 FastAPI 的 `/api/agui` 接口；不需要单独部署或启动 CopilotKit Runtime。会话、用户身份和 Agent 参数由 FastAPI 负责校验与隔离。

## 运行交互式 Demo

```bash
# 使用默认用户和默认会话
.venv/bin/python -m deepagent_app.cli

# 指定用户和会话
.venv/bin/python -m deepagent_app.cli --user alice --thread-id alice-session-001
```

启动后可以持续输入问题，Agent 会以 token 流式输出回答。输入 `/quit` 或 `/exit` 退出。
`--user` 决定长期记忆 namespace，`--thread-id` 决定 checkpointer 的会话线程；同一个 thread ID 会恢复同一段对话上下文。
当前使用 PostgreSQL 保存 checkpointer 和 store：固定 `thread_id` 保留同一会话上下文，程序重启后仍可恢复。长期记忆按 `user_id` 隔离，并拆分为 `/memories/profile.md`、`preferences.md`、`facts.md` 和 `conversation-summary.md` 多个 key。首次启动时会自动创建 LangGraph 所需的数据表。Web 版 Agent 使用用户隔离的 `FilesystemBackend` workspace：每个用户只能访问 `.deepagent-workspaces/<user_id>/`，并将 `/memories/` 与 `/skills/` 路由到 PostgreSQL Store；Agent 看到的仍是 `/notes.md` 这样的虚拟路径，不会暴露宿主机真实路径。

Demo 包含：

1. `project_status` 和 `add_numbers` 两个本地 LangChain 工具；
2. `docs-langchain` 与 `reference-langchain` 两个远程 MCP 服务；
3. 使用 `ChatDeepSeek` 驱动 `create_deep_agent`；
4. 使用 PostgreSQL 持久化 checkpointer（会话状态）和 store（按 user_id 隔离的跨线程长期存储）；长期记忆按 profile、preferences、facts 和 conversation-summary 分文件保存。

## 模块结构

- `deepagent_app/models.py`：集中初始化和导出模型。
- `deepagent_app/streaming.py`：命令行流式问答工具类。
- `deepagent_app/agent_tools.py`：本地工具和记忆配置。
- `deepagent_app/agent_factory.py`：统一创建 Deep Agent。
- `deepagent_app/platform_config.py`、`platform_repository.py`：声明式平台配置与 PostgreSQL 仓储。
- `deepagent_app/model_factory.py`、`mcp_registry.py`、`agent_runtime.py`：模型/MCP 资源解析、版本化 Agent 缓存和 `create_deep_agent()` 运行时构建。
- `deepagent_app/cli.py`：命令行入口。
- `deepagent_app/web.py`：FastAPI Web 后端、认证、资源管理、会话锁定和 SSE 对话接口。
- `frontend/`：React + TypeScript + Vite 前端源码；构建产物输出到 `deepagent_app/static/app/`。
- `.mcp.json`：项目级 `docs-langchain` 与 `reference-langchain` MCP 配置。
- `.agents/skills/`：LangChain Skills 安装结果；项目内 `skills/` 是可由后台管理的运行时 Skill。
- `docker-compose.yml`：启动本地 PostgreSQL，并通过 Docker volume 持久化数据。

## PostgreSQL 管理

```bash
# 查看容器日志
docker compose logs -f postgres
# 进入 psql
docker compose exec postgres psql -U deepagent -d deepagent
# 删除容器和数据（谨慎）
docker compose down -v
```

## PostgreSQL 为什么适合这个项目

PostgreSQL 和 MySQL 都能做业务数据库；本项目选择 PostgreSQL 主要是因为 LangGraph 官方提供了成熟的 `PostgresSaver` 和 `PostgresStore`，可以直接保存复杂 JSON 状态和跨会话记忆。PostgreSQL 还拥有更强的 JSONB、事务、索引和扩展能力，后续接入向量检索或复杂查询更方便。MySQL 也完全可以用于业务系统，但在本项目中需要自行实现或寻找对应的 LangGraph 持久化适配层。

## Chat 图表渲染

Chat 页面支持 Mermaid 流程图和 ECharts 数据图表，包含趋势播放、时间滑块、原始数据表和历史回放。默认开发协作助手会加载项目内 `visualization` Skill；自定义 Agent 可在后台选择该 Skill 并发布。协议、启用方法和验收命令见 [图表渲染说明](doc/visualization.md)。

## 仅测试 MCP

```bash
.venv/bin/python -m deepagent_app.cli --mcp-only
```
