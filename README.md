# Deep Agent Platform

<p align="center">
  <strong>基于 Deep Agents · LangGraph · AG-UI · FastAPI · React 的企业级多智能体平台</strong>
</p>

<p align="center">
  <img alt="Python" src="https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white" />
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white" />
  <img alt="LangGraph" src="https://img.shields.io/badge/LangGraph-PostgresSaver%20%26%20Store-1C3C3C" />
  <img alt="React" src="https://img.shields.io/badge/React-TypeScript%20%2B%20Ant%20Design-61DAFB?logo=react&logoColor=111" />
  <img alt="AG-UI" src="https://img.shields.io/badge/Protocol-AG--UI%20SSE-6366F1" />
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white" />
</p>

Deep Agent Platform 是一个面向生产实践的多智能体管理与对话平台：提供**版本化 Agent 发布与会话锁定**、**分层 RBAC 权限与双层运行时能力门控**、**AG-UI 实时流式交互与 HITL 人工审批恢复**、**多厂商模型与 MCP / Skill 统一注册**，以及**用户级隔离 Workspace 与 PostgreSQL 跨会话长期记忆**。

![Deep Agent Platform 系统架构全景](docs/images/hero-architecture.png)

---

## 核心能力一览

| 能力域 | 核心特性 | 实现亮点 |
|---|---|---|
| **版本化 Agent 与会话锁定** | 草稿编辑、版本发布、历史清理、状态启停 | 新建对话绑定 `agent_id + agent_version + runtime_key`，整个会话生命周期策略稳定不变 |
| **分层权限与运行时门控** | 用户 / 部门 / 角色 / 权限组、Agent 访问组与能力组分离 | 运行时取「用户有效授权 ∩ Agent 配置」，并通过 `CapabilityAuthorizationMiddleware` 隐藏并拦截越权调用 |
| **AG-UI 流式交互与 HITL** | 实时 Markdown、工具卡片、子智能体进度、审批与提问中断 | 前端通过官方 `@ag-ui/client` 直连 `POST /api/agui`，审批/提问后用 `Command(resume=...)` 恢复同一 `thread_id` |
| **多厂商模型与密钥托管** | DeepSeek、通义千问、智谱 GLM、Kimi、OpenAI 及兼容接口 | 支持后台模型拉取、连通性测试、余额查询；API Key 经服务端加密落库（`model_secrets.py`） |
| **MCP 与 Skill 生态** | Streamable HTTP / SSE / stdio MCP 发现、SKILL.md 上传校验 | Skill 内容按只读方式挂载到 `/skills/`（`ReadOnlyBackend`），与可读写工作区隔离 |
| **隔离沙箱与长期记忆** | 用户私有 `.deepagent-workspaces/<user_id>/` + `/memories/` | 通过 `CompositeBackend` 路由，将 `profile.md` 等长期记忆持久化到 `AsyncPostgresStore` |
| **图表与结构化可视化** | ECharts（折线/面积/柱状/饼图/散点 + 时间轴）与 Mermaid | 前端严格 Schema 校验防注入，支持放大拖拽画布与原始数据表查看 |

---

## 架构与核心机制

### 1. 分层权限与运行时双层能力门控

平台将“**用户拥有哪些能力（Capability）**”与“**Agent 允许使用哪些能力（Tool Policy）**”解耦：用户可直接加入权限组，也可通过所属部门或角色间接继承并集；内置文件/命令工具则在 Agent 版本配置中独立控制（`auto` / `approval` / `disabled`）。

![分层权限与运行时双层能力门控](docs/images/permission-model.png)

更多权限表结构与边界约束见 [权限模型决策记录](docs/permission-model.md)。

### 2. AG-UI 实时流式交互与 HITL 人工审批闭环

高危文件写入/编辑/删除或需要补充澄清（`ask_user`）时，LangGraph 会自动挂起执行并保存 Checkpoint；前端渲染审批或结构化问答卡片，用户确认后直接沿原 `thread_id` 恢复推理。

![AG-UI 实时流式交互与 HITL 人工审批闭环](docs/images/hitl-agui-flow.png)

图表协议、渲染约束与 `visualization` Skill 启用方式见 [图表渲染说明](doc/visualization.md)。

---

## 项目结构

```text
deepagent-platform/
├── deepagent_app/
│   ├── web.py                  # FastAPI 主入口：用户/后台鉴权、资源 CRUD、AG-UI SSE 接口
│   ├── agent_runtime.py        # 版本化 Agent 懒加载缓存、CapabilityAuthorizationMiddleware
│   ├── agent_factory.py        # 统一 Deep Agent 构建逻辑（CLI / Web 共用）
│   ├── agent_tools.py          # 本地工具（ask_user, render_ui, move_file 等）与记忆配置
│   ├── model_factory.py        # 多厂商模型构造、模型列表拉取、连通性与余额检测
│   ├── model_secrets.py        # 模型 API Key 服务端加解密（Fernet）
│   ├── mcp_registry.py         # MCP 连接构建、工具发现与健康状态落库
│   ├── platform_config.py      # Pydantic 声明式配置契约、摘要参数归一化、默认工具策略
│   ├── platform_repository.py  # PostgreSQL 业务表初始化、版本化仓储与有效权限查询
│   ├── read_only_backend.py    # /skills/ 只读存储后端封装
│   ├── streaming.py            # CLI 控制台流式输出
│   └── cli.py                  # 命令行入口与 --mcp-only 连通性测试
├── frontend/
│   ├── src/                    # React + TypeScript + Vite + Ant Design X 源码
│   └── tests/                  # 前端单元测试与 Playwright 浏览器自动化测试
├── skills/                     # 平台可管理的运行时 Skill（如 visualization, code-review 等）
├── tests/                      # Python 后端单元测试（unittest）
├── scripts/web-service.sh      # Web 服务安全启停脚本（PID + 命令行校验）
├── docs/                       # 权限模型、UI 迁移、项目待办与架构图解
├── doc/                        # PRD、实现计划、可视化说明等设计文档
├── docker-compose.yml          # PostgreSQL 16 本地容器编排
├── .env.example                # 环境变量模板
└── requirements.txt            # Python 依赖清单
```

---

## 快速开始

### 1. 克隆项目与安装后端依赖

```bash
git clone https://github.com/lizz0725/deepagent-platform.git
cd deepagent-platform

uv venv .venv --python python3
uv pip install --python .venv/bin/python -r requirements.txt
```

### 2. 配置环境变量

复制模板文件并根据本地环境填写：

```bash
cp .env.example .env
```

核心环境变量说明：

| 变量名 | 说明 | 示例 / 默认值 |
|---|---|---|
| `POSTGRES_URI` | PostgreSQL 连接串 | `postgresql://deepagent:deepagent@localhost:5432/deepagent` |
| `DEEPSEEK_API_KEY` | 默认模型或 CLI 模式所需 API Key | `your-deepseek-api-key-here` |
| `ADMIN_USERNAME` | 首次启动自动初始化的管理员用户名 | `admin` |
| `ADMIN_PASSWORD` | 首次启动自动初始化的管理员密码 | `change-this-admin-password` |
| `DEEPAGENT_MODEL_SECRET_KEY` | 模型密钥加密主密钥（未设时本地自动生成到 `.runtime/`） | 建议生产环境显式配置 |

### 3. 启动 PostgreSQL 与构建前端

```bash
# 启动 PostgreSQL 16
docker compose up -d postgres

# 构建前端静态资源（输出至 deepagent_app/static/app/）
cd frontend && npm install && npm run build && cd ..
```

### 4. 启动 Web 服务

统一通过项目管理脚本启停 FastAPI 服务：

```bash
scripts/web-service.sh start
scripts/web-service.sh status
```

启动完成后可访问：
- **用户对话前台**：<http://127.0.0.1:8000/>
- **管理配置后台**：<http://127.0.0.1:8000/admin>（使用 `.env` 中配置的管理员账号登录）

---

## 运维与 CLI 工具

### Web 服务生命周期

```bash
scripts/web-service.sh start     # 启动服务（记录 PID 到 .runtime/）
scripts/web-service.sh restart   # 重启服务
scripts/web-service.sh status    # 检查进程与 HTTP 健康状态
scripts/web-service.sh logs -f   # 实时追踪运行日志
scripts/web-service.sh stop      # 仅停止由本脚本托管的进程
```

### 命令行交互与 MCP 连通性检查

```bash
# 仅测试 .mcp.json 中的远程 MCP 连通性（无需模型 API Key）
.venv/bin/python -m deepagent_app.cli --mcp-only

# 运行交互式命令行 Demo（支持 --user 与 --thread-id 隔离记忆与会话）
.venv/bin/python -m deepagent_app.cli --user alice --thread-id alice-session-001
```

### 数据库管理

```bash
docker compose logs -f postgres
docker compose exec postgres psql -U deepagent -d deepagent
```

---

## 自动化测试

```bash
# 后端单元测试
.venv/bin/python -m unittest discover -s tests

# 前端类型检查与单元测试（需要 Node.js 22.18+）
cd frontend && npm run typecheck && npm test
```

`frontend/package.json` 中同时提供了多项 Playwright 浏览器验收脚本（如 `test:chat:browser`、`test:interrupt:browser`、`test:ui:browser` 等）。

---

## 安全边界与演进规划

- **密钥隔离**：模型 API Key 在服务端通过加密主密钥保护后再入库，接口不向浏览器回显明文凭证。
- **沙箱与权限**：用户工作区按 `user_id` 独立隔离（`virtual_mode=True`），`/skills/` 只读挂载，敏感内置工具默认需要人工审批或禁用。
- **后续演进**：当前正在规划加密存储 MCP 请求头敏感凭证、导出含图表图片的离线 Markdown 报告、以及历史会话中保留人工审核轨迹等能力，详见 [项目待办](docs/TODO.md)。
