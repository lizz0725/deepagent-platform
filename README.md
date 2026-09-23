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
.venv/bin/python -m deepagent_app.web
```

然后打开 <http://127.0.0.1:8000>。首次使用点击“注册”，之后登录即可看到当前用户的会话历史。点击“＋”创建新会话，新会话会生成新的 `thread_id`；点击左侧历史会话则继续复用原来的 `thread_id`。长期记忆按登录用户的内部 `user_id` 隔离。调用 `move_file` 或内置 `delete` 前，页面会弹出人工审批。

## 运行交互式 Demo

```bash
# 使用默认用户和默认会话
.venv/bin/python -m deepagent_app.cli

# 指定用户和会话
.venv/bin/python -m deepagent_app.cli --user alice --thread-id alice-session-001
```

启动后可以持续输入问题，Agent 会以 token 流式输出回答。输入 `/quit` 或 `/exit` 退出。
`--user` 决定长期记忆 namespace，`--thread-id` 决定 checkpointer 的会话线程；同一个 thread ID 会恢复同一段对话上下文。
当前使用 PostgreSQL 保存 checkpointer 和 store：固定 `thread_id` 保留同一会话上下文，程序重启后仍可恢复。长期记忆按 `user_id` 隔离，并拆分为 `/memories/profile.md`、`preferences.md`、`facts.md` 和 `conversation-summary.md` 多个 key。首次启动时会自动创建 LangGraph 所需的数据表。Web 版 Agent 的普通路径使用 `FilesystemBackend` 写入当前项目目录；只有 `/memories/` 路径写入 PostgreSQL。创建本地文件时直接使用 `/文件名.md`，不要使用 `/Users/...` 绝对路径。

Demo 包含：

1. `project_status` 和 `add_numbers` 两个本地 LangChain 工具；
2. `docs-langchain` 与 `reference-langchain` 两个远程 MCP 服务；
3. 使用 `ChatDeepSeek` 驱动 `create_deep_agent`；
4. 使用 PostgreSQL 持久化 checkpointer（会话状态）和 store（按 user_id 隔离的跨线程长期存储）；长期记忆按 profile、preferences、facts 和 conversation-summary 分文件保存。

## 模块结构

- `deepagent_app/models.py`：集中初始化和导出模型。
- `deepagent_app/streaming.py`：命令行流式问答工具类。
- `deepagent_app/agent_tools.py`：本地工具、MCP 配置和记忆配置。
- `deepagent_app/agent_factory.py`：统一创建 Deep Agent。
- `deepagent_app/cli.py`：命令行入口。
- `deepagent_app/web.py`：FastAPI Web 后端、演示登录、会话历史和对话接口。
- `deepagent_app/static/`：原生 HTML/CSS/JavaScript 前端页面。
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

## 仅测试 MCP

```bash
.venv/bin/python -m deepagent_app.cli --mcp-only
```
