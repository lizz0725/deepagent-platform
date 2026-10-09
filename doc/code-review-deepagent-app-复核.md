# deepagent_app 代码审查报告（会话 8 · 复核 + 增量）

> 整理自与壮壮的对话（会话 8）。审查对象：`/deepagent_app/` 全部 Python 模块 + `static/` 前端 + 依赖与部署配置。
>
> 审查方式：通过 `code-reviewer` 子智能体执行，**只读，未修改任何文件**；遵循 `/skills/code-review/SKILL.md` 的规范（先读文件再下结论、按严重度排序、给出路径+行号、区分阻断与可选、只给最小修复建议）。
>
> 本文是**第二轮审查**，性质是「复核 + 增量」：先逐条复核会话 7 报告（`/doc/code-review-deepagent-app.md`）的 36 条问题是否仍成立，再找旧报告遗漏的新问题。
>
> 配套文档：
> - `/doc/code-review-deepagent-app.md` —— **会话 7 的原始报告**，本文的复核对象。两文对照可看出「哪些问题被采纳了」。
> - `/doc/反者道之动解析.md`、`/doc/道德经索引.md`、`/doc/老子与道教关系.md`、`/doc/道家人物关系.md`、`/doc/庄子.md` —— 均为典籍知识库，与本文无内容关联，仅共享同一 `/doc/` 目录。

---

## 零、一句话结论

> **旧报告的 5 条阻断级问题全部仍然成立（B5 仅部分修复），11 条重要问题中 10 条原样存在、1 条（I2）部分缓解；同时发现 3 条旧报告遗漏的新问题，其中 1 条为阻断级（`conversation_messages` 的 `snapshot.values` 无 None 保护，与旧 M4 同源但影响面更大）。**

**三句更精确的表述**：

1. **旧问题复核结果：B1/B2/B3/B4 仍存在，B5 部分修复；I1、I3–I11 仍存在，I2 部分修复；M1、M5 部分修复，其余 M 与全部 O 仍存在。** 未发现任何一条被完整修复。
2. **新发现 3 条**：N1（阻断级，`web.py:291` 的 `snapshot.values` 无 None 保护，旧 M4 只覆盖了同一处但低估了严重度）、N2（重要，`web.py:130-147` 的 `_current_user` 依赖 `app.state.runtime`，在 lifespan 未完成时抛 `AttributeError` 而非 401）、N3（次要，`app.js:110` 的 `done` 分支未重置 `answerTarget`，与 B4 的续写建模问题叠加）。
3. **不确定项 8 条**，全部依赖运行时验证或版本行为，**不要当成已确认 bug**；其中第 1、2、3 条分别决定 I1、I8、N1 的真实严重度。

---

## 一、复核方法

| 项 | 说明 |
|---|---|
| 复核对象 | `/doc/code-review-deepagent-app.md`（240 行，会话 7）中的 B1–B5、I1–I11、M1–M10、O1–O10，共 36 条 |
| 复核方式 | 逐条回到源码定位，确认问题是否仍存在；**不依赖旧报告的描述**，以当前代码为准 |
| 状态定义 | **仍存在** = 代码与旧描述一致；**部分修复** = 有改动但未解决核心问题；**已修复** = 核心问题已解决 |
| 增量部分 | 在复核之外，重新通读全部文件，找旧报告未覆盖的问题（N 系列） |
| 只读声明 | 本次审查未创建、修改或删除任何文件 |

---

## 二、旧问题复核表

### 2.1 阻断级 B1–B5

| 编号 | 旧描述摘要 | 当前状态 | 证据（文件:行号） |
|---|---|---|---|
| **B1** | Cookie 无 `secure` + 无 CSRF | **仍存在** | `web.py:208` `set_cookie(..., httponly=True, samesite="lax", max_age=...)` 仍无 `secure`；`web.py:233` `delete_cookie(SESSION_COOKIE)` 无任何属性；全仓 `grep "secure"` 无匹配；`/api/chat`、`/api/chat/resume`、`/api/conversations`、`/api/logout` 均无 Origin/CSRF 校验 |
| **B2** | 注册把任何 DB 异常当「用户名已存在」 | **仍存在** | `web.py:187-195`：`try: INSERT ... except Exception: await conn.rollback(); raise HTTPException(409, "用户名已存在")`，未区分 `UniqueViolation` |
| **B3** | 前端 SSE 解析脆弱 + JSON.parse 无 try/catch | **仍存在** | `app.js:85` `event.split('\n').find(item => item.startsWith('data: '))`（只认带空格前缀）；`app.js:86` `JSON.parse(line.slice(6))` 无 try/catch，解析失败会抛出并终止 `consume` 循环 |
| **B4** | 中断恢复状态机缺口 | **仍存在** | `web.py:443-444`：`if not interrupted: yield done`，中断路径不发 `done`；`app.js:110` 只在 `done` 时 `flush()`；`app.js:122` `answerTarget = continuation; answerRendered = ''` 仍重置已渲染内容；`web.py:291-301` 历史回放仍把续写合并为一条 |
| **B5** | `move_file` 路径校验 TOCTOU / 符号链接 / `/memories` 无尾斜杠 | **部分修复** | `agent_tools.py:95` 已改为 `path == MEMORY_DIR or path.startswith(MEMORY_DIR)`，**`/memories` 无尾斜杠已被拦截**（旧报告指出的行为不一致已修）；但 `agent_tools.py:97-99` 的 `resolve()` + `agent_tools.py:111` `rename()` 之间仍存在 TOCTOU 窗口，符号链接绕过风险未处理 |

### 2.2 重要问题 I1–I11

| 编号 | 旧描述摘要 | 当前状态 | 证据（文件:行号） |
|---|---|---|---|
| **I1** | thinking 配置双写 | **仍存在** | `agent_tools.py:53-55` 中间件 `request.model.bind(extra_body=...)`；`web.py:401-405` `agent.astream(..., extra_body={...})` 仍并存 |
| **I2** | `models.py` import 时强制要 API Key | **部分修复** | `models.py:61-62` 仍在模块顶层执行 `deepseek_chat = create_deepseek_chat()` / `deepseek_flash = create_deepseek_flash(thinking=False)`，`_required_api_key()`（`models.py:19-25`）仍 `raise RuntimeError`。**但** `cli.py:50` 仍是延迟 import，`--mcp-only` 路径（`cli.py:47-48`）在 import 前就 `return`，README 承诺的用法仍可用；`web.py:27` 仍是顶层 import，无 key 时 Web 仍无法启动。故为部分修复（CLI 侧侥幸可用，Web 侧仍崩） |
| **I3** | `project_status` 用 `Path.cwd()` 而非 `project_root` | **仍存在** | `agent_tools.py:74` `root = Path.cwd()`；`agent_tools.py:92` `root = Path.cwd().resolve()`；对比 `agent_factory.py:35` `root = (project_root or Path.cwd()).resolve()` |
| **I4** | 每请求多次获取 DB 连接 | **仍存在** | `web.py:134`（`_current_user`）、`web.py:343`（chat 会话校验）、`web.py:458`（resume 校验）等，单请求 2–3 次 `pool.connection()` |
| **I5** | `chat` 会话创建并发竞态 | **仍存在** | `web.py:344-359`：先 `SELECT title`，不存在再 `INSERT`，非原子；`thread_id` 为 PRIMARY KEY（`web.py:117`），并发下第二个 INSERT 触发唯一冲突且未捕获 |
| **I6** | 流式异常信息回传客户端 | **仍存在** | `web.py:445-446` `except Exception as exc: yield ... {'type': 'error', 'content': str(exc)}` |
| **I7** | 摘要识别用字符串前缀，与中文 prompt 不匹配 | **仍存在** | `web.py:305-309` `_is_summary_message` 仍用 `content.startswith("Here is a summary of the conversation to date:")`；`agent_factory.py:63-71` `summary_prompt` 仍为中文；`web.py:370-379` `_contains_summary_marker` 仍递归遍历任意嵌套结构 |
| **I8** | CLI 与 Web 流式解析重复且不一致 | **仍存在** | `streaming.py:29-40` `_text` 只认 `{"text","output_text"}`，丢弃 reasoning；`web.py:312-329` `_message_parts` 处理 reasoning。两处逻辑仍重复且不一致 |
| **I9** | `run_console` 吞掉所有异常 | **仍存在** | `streaming.py:83-86` `except Exception as exc: print(f"\n调用失败：{exc}")`，无 `logging.exception`，不区分可恢复/不可恢复 |
| **I10** | docker-compose 弱口令 + 端口暴露 | **仍存在** | `docker-compose.yml:9` `POSTGRES_PASSWORD: deepagent`；`docker-compose.yml:10-11` `ports: - "5432:5432"`（绑定 0.0.0.0） |
| **I11** | CDN 加载 marked/DOMPurify 无 SRI | **仍存在** | `index.html:33-34` 两个 `<script src="https://cdn.jsdelivr.net/...">` 均无 `integrity`/`crossorigin` |

### 2.3 次要问题 M1–M10

| 编号 | 旧描述摘要 | 当前状态 | 证据（文件:行号） |
|---|---|---|---|
| **M1** | scrypt 参数硬编码且编码串无版本前缀 | **部分修复** | `web.py:82` 已改为 `f"scrypt${salt.hex()}${digest.hex()}"`（**有 scheme 前缀**），但 `web.py:81` 参数 `n=2**14, r=8, p=1` 仍硬编码、编码串未记录参数，调参后老用户仍无法登录 |
| **M2** | 会话过期时间两处硬编码；过期行不清理 | **仍存在** | `web.py:113` `interval '30 days'` 与 `web.py:208` `max_age=30 * 86400` 两处独立；无清理过期 session 的语句 |
| **M3** | `delete_cookie` 属性与 `set_cookie` 不对称 | **仍存在** | `web.py:233` `response.delete_cookie(SESSION_COOKIE)` 无 `path`/`samesite`/`secure` |
| **M4** | `snapshot.values` 为 None 会抛 AttributeError | **仍存在**（且低估，见 N1） | `web.py:291` `snapshot.values.get("messages", [])` 无 `or {}` 保护 |
| **M5** | `api()` 丢失 HTTP 状态码 | **部分修复** | `app.js:7-17` 现在通过 `res.ok` + `data.detail` 区分错误并抛出带 detail 的 Error，**但未保留 `res.status`**，调用方仍无法区分 401 与 500；`app.js:157` 初始化仍靠 `catch { showAuth(); }`，任何 500 都被当成未登录 |
| **M6** | `stopCurrentGeneration` 在 `flush` 定义前赋值 | **仍存在** | `app.js:48` 赋值，`app.js:60` 才定义 `flush`（靠运行时求值侥幸可用） |
| **M7** | `waitForPaint` 轮询忙等 | **仍存在** | `app.js:59` `new Promise(resolve => { const check = () => (thoughtQueue \|\| answerQueue \|\| timer) ? setTimeout(check, 20) : resolve(); check(); })` |
| **M8** | 依赖无版本约束 | **仍存在** | `requirements.txt:1` `deepagents`、`:4` `langchain-deepseek`、`:8` `langgraph-checkpoint-postgres` 均无约束；代码依赖 `deepagents.middleware.summarization`（`agent_factory.py:10`）内部路径 |
| **M9** | README 工具清单与实现不符 | **仍存在** | `README.md:69` 仍写「`project_status` 和 `add_numbers` 两个本地 LangChain 工具」，实际 `agent_factory.py:75` 注册三个（含 `move_file`）；`README.md:51` 提到内置 `delete`，`agent_tools.py` 未定义 |
| **M10** | `--inspect-store` 在 MCPAdapter 上下文内 | **仍存在** | `cli.py:42` `async with MCPAdapter(...)`，`cli.py:63-65` `--inspect-store` 分支仍在其内部 |

### 2.4 可选优化 O1–O10

| 编号 | 当前状态 | 证据 |
|---|---|---|
| O1 | 仍存在 | `web.py:44` `agent: Any` |
| O2 | 仍存在 | `web.py:174` `app.mount("/static", ...)` 无缓存头；`index.html:7,35` 靠 `?v=` 破缓存 |
| O3 | 仍存在 | `web.py:477` `uvicorn.run(app, host="127.0.0.1", port=8000, reload=False)` 硬编码 |
| O4 | 仍存在 | `agent_tools.py:22-27` `MCP_CONFIG` 硬编码 URL |
| O5 | 仍存在 | `agent_tools.py:75-79` `root.rglob("*")` 全量遍历再截断 50 |
| O6 | 仍存在 | `app.js:36-39` `renderConversations` 全量重建 DOM |
| O7 | 仍存在 | `styles.css:10-11` 整份 CSS 压缩成单行 |
| O8 | 仍存在 | `web.py:50-76` Pydantic 模型无 `extra="forbid"` |
| O9 | 仍存在 | `streaming.py:16,24` `thread_id` 与 `config` 语义重叠 |
| O10 | 仍存在 | `agent_factory.py:52-56` `summary_trigger`/`summary_keep` 硬编码 |

### 2.5 复核小结

| 状态 | 数量 | 明细 |
|---|---|---|
| **完整修复** | **0** | — |
| **部分修复** | **4** | B5、I2、M1、M5 |
| **仍存在** | **32** | B1–B4、I1、I3–I11、M2–M4、M6–M10、O1–O10 |

> **值得注意的事实**：36 条问题中**没有一条被完整修复**。4 条「部分修复」的共同特征是——**修了最容易改的那一半**（加个前缀、加个条件判断、加个 detail 字段），而**核心风险原样保留**（TOCTOU 窗口、Web 侧顶层 import、参数未记录、status 未保留）。这个模式本身值得注意：它说明修复动作是「按报告字面打勾」而非「按风险闭环」。

---

## 三、新发现问题

### 3.1 阻断级 B

#### N1. `conversation_messages` 对 `snapshot.values` 无 None 保护，checkpointer 与业务表不同步时整个历史接口 500

- **位置**：`/deepagent_app/web.py:287-291`
- **事实**：`snapshot = await runtime.agent.aget_state(...)` 后直接 `for message in snapshot.values.get("messages", [])`。`snapshot.values` 在 LangGraph 中当该 thread 尚无 checkpoint 时可能为 `None`（旧报告 M4 已指出同一处，但归为「次要」）。
- **为什么是问题**：`app_conversations` 表里存在 `thread_id`（`web.py:281-285` 校验通过），但 checkpointer 里没有对应 checkpoint 时（例如：会话刚由 `/api/conversations` 创建、用户还没发过消息就点开历史；或 checkpointer 表被单独清理），`snapshot.values` 为 `None` → `AttributeError: 'NoneType' object has no attribute 'get'` → 未捕获 → 500。前端 `app.js:42` 的 `catch` 会显示「加载失败」，但这是**正常用户操作路径**（新建会话后立即点开），不是异常路径。
- **严重度判定**：旧报告把它列为 M4（次要），但触发条件是**常规 UI 操作**而非罕见边界，且影响整个历史接口，故升级为阻断级。
- **最小修复**：`for message in (snapshot.values or {}).get("messages", []):`
- **推断标注**：`snapshot.values` 是否真的会为 `None` 取决于 langgraph 版本行为，**需运行时验证**（见 §五 不确定项 3）。若实测恒为 `{}`，则本条降级为防御性改进。

### 3.2 重要 I

#### N2. `_current_user` 依赖 `app.state.runtime`，lifespan 未完成时抛 `AttributeError` 而非 401

- **位置**：`/deepagent_app/web.py:130-133`
- **事实**：`_current_user` 第一行 `runtime: Runtime = app.state.runtime`，随后 `if not session: raise HTTPException(401)`。若 `app.state.runtime` 尚未被 lifespan 赋值（`web.py:169`），访问 `app.state.runtime` 会抛 `AttributeError`。
- **为什么是问题**：lifespan 中 `MCPAdapter`（`web.py:155`）与 `checkpointer.setup()`（`web.py:161`）都是网络/DB 操作，启动可能耗时数秒。此窗口内到达的 `/api/me`、`/api/conversations` 等请求会得到 500（`AttributeError`）而非 401/503，前端 `app.js:157` 的 `catch { showAuth(); }` 会误判为「未登录」并弹登录框，用户登录后仍可能失败，体验混乱。属错误处理与边界条件缺陷。
- **最小修复**：`runtime = getattr(app.state, "runtime", None)`，为 `None` 时 `raise HTTPException(503, "服务正在启动")`。
- **推断标注**：FastAPI 在 lifespan 完成前是否接受请求取决于 ASGI server 行为（uvicorn 通常等 lifespan startup 完成才接受连接），**需运行时验证**（见 §五 不确定项 4）。若 uvicorn 确实阻塞到 startup 完成，则本条仅在多 worker / 异常重启场景成立。

#### N3. `done` 分支未重置 `answerTarget`，与 B4 的续写建模问题叠加

- **位置**：`/deepagent_app/static/app.js:110`、`app.js:122`
- **事实**：`approval` 分支（`app.js:122`）把 `answerTarget` 指向新建的 `continuation` 节点。若同一条流中后续再收到 `done`（`app.js:110`），`done` 分支只做 `flush()` 与关闭思考面板，**不重置 `answerTarget`**。因此续写内容会继续写入 `continuation` 节点，而 `answerRendered` 已在 `app.js:122` 被清空。
- **为什么是问题**：这是 B4 的延伸——即使服务端将来补发 `done`，前端仍会把「审批前的答案」与「审批后的续写」渲染成两个独立 DOM 节点，而历史回放（`web.py:291-301`）把它们合并为一条。**前后端对「一条消息」的建模不一致**在 `done` 路径下依然存在。
- **最小修复**：在 `app.js:110` 的 `done` 分支中，若存在 `continuation` 节点，把其内容合并回主 `answer-content` 后再移除，或统一由服务端在 `done` 前把续写合并进同一条消息。
- **推断标注**：当前服务端在中断路径**不发** `done`（`web.py:443-444`），所以本条在现有代码下**不会触发**；它是「若按 B4 建议补发 `done` 则会暴露」的潜在缺陷。标注为**推断**。

### 3.3 次要 M

| # | 位置 | 问题 | 最小修复 |
|---|---|---|---|
| N4 | `web.py:342` | `thread_id = request.thread_id or f"{user['id']}-{uuid4()}"`：客户端可传入**任意** `thread_id`，`web.py:344-353` 的校验只查 `user_id` 匹配，不匹配则**新建**一条属于当前用户的会话记录。更实际的问题是：客户端传入的 `thread_id` 若与 checkpointer 中**其他用户**的 thread 相同，`web.py:361` 的 `_stream_response` 会以该 `thread_id` 调用 agent，**可能读到他人 checkpoint**（取决于 checkpointer 是否按 thread_id 全局唯一） | 校验 `thread_id` 必须属于当前用户，否则 403；或服务端强制生成 thread_id，不接受客户端传入 |
| N5 | `web.py:265` | `thread_id = f"{user['id']}-{uuid4()}"` 与 `web.py:342` 的生成规则重复，两处独立实现 | 抽成 `_new_thread_id(user_id)` 函数 |
| N6 | `app.js:128` | `finish` 中 `fetch('/api/chat/resume', ...)` 未检查 `response.ok` 就交给 `consume`；`consume`（`app.js:78`）会检查，但错误信息是 `await response.text()` 的原始响应体，可能把服务端 500 的 HTML 错误页直接显示给用户 | 在 `consume` 中对非 JSON 响应做兜底文案 |
| N7 | `web.py:421` | `tool_id = ... or f"result-{len(seen_tool_calls)}"`：用 `len(seen_tool_calls)` 生成 fallback id，若同一批 tool 结果并发到达，`len` 可能相同导致 id 冲突，前端 `toolCards`（`app.js:90`）会复用同一张卡片 | 用 `uuid4()` 或递增计数器 |
| N8 | `agent_factory.py:50,78` | `skills_root = root / "skills"`，`skills=[str(skills_root / "code-review")]` 与 `skills=[str(skills_root)]` 同时传入；`/skills/code-review` 目录**实际存在**（已确认），但 `code-reviewer` 子智能体的 `skills` 指向 `code-review` 子目录，而主 agent 指向 `skills` 根目录，两者语义不同，易混淆 | 明确注释两者差异，或统一为根目录 + 子目录约定 |

### 3.4 可选 O

- **N9** `web.py:31` `load_dotenv()` 在模块顶层执行，与 `models.py:16` 重复调用（幂等但冗余）。
- **N10** `app.js:142` `loadConversations().then(...)` 未 `await`，`sendMessage` 返回后 `stopCurrentGeneration` 已被置空（`app.js:143`），但 `loadConversations` 仍在飞行；若此时用户点「停止生成」将无效。属时序细节。
- **N11** `web.py:451` `headers={"Cache-Control": "no-cache", ...}` 对 SSE 正确，但未设 `Connection: keep-alive`；多数场景无影响。

---

## 四、值得肯定之处

- **模块划分清晰**：models / streaming / agent_tools / agent_factory / cli / web 职责分明，`agent_factory.build_deep_agent` 被 CLI 与 Web 共用（`cli.py:67`、`web.py:163`），避免重复构建。
- **SQL 全部参数化**：`web.py` 中所有查询均用 `%s` 占位（如 `web.py:140`、`189`、`217`、`281`、`345`），**未发现注入**。
- **密码处理规范**：scrypt + `hmac.compare_digest`（`web.py:81`、`91`），且 `_password_matches` 对格式错误返回 `False` 而非抛异常（`web.py:92-93`）。
- **会话 token 只存哈希**：`_session_hash`（`web.py:96-97`）用 SHA-256 存储，DB 泄露不直接暴露 token。
- **前端 XSS 防护到位**：`renderMarkdown` 有 DOMPurify + `escapeHtml` 兜底（`app.js:22-23`）；审批卡片对 `description` 转义（`app.js:119`）；工具名用 `textContent`（`app.js:94`）。
- **未配置 CORS**，默认同源，属安全默认。
- **模型超时与重试**：`models.py:34-35` `timeout=120, max_retries=2`。
- **B5 的 `/memories` 无尾斜杠问题已修复**（`agent_tools.py:95`），说明上一轮审查有被采纳。

---

## 五、不确定项（需运行时验证，**勿当已确认 bug**）

1. **`agent.astream(..., extra_body=...)` 的实际行为**（`web.py:401-405`）：LangGraph 是否接受并透传该 kwarg，还是静默忽略/报错。这直接决定 I1 的严重度——若被忽略，则中间件（`agent_tools.py:53-55`）是唯一生效来源，I1 降级为「冗余配置」；若报错，则 `thinking=True` 时整个流会失败。
2. **`stream_mode=["messages","updates"]` + `version="v2"` 的 chunk 结构**（`web.py:395-406`）：`chunk.get("type")` 与 `chunk["data"]` 的形态依赖具体 langgraph 版本，未固定版本（M8）时无法静态确认。决定 I8 与 `web.py:407-438` 分支逻辑是否正确。
3. **`snapshot.values` 是否真会为 `None`**（`web.py:291`）：决定 N1 是阻断级还是防御性改进。验证方法：新建会话后不发消息直接调用 `/api/conversations/{thread_id}/messages`。
4. **lifespan 未完成时是否接受请求**（`web.py:130-133`）：决定 N2 是否成立。验证方法：在 `MCPAdapter` 连接前加 `sleep`，启动后立即请求 `/api/me`。
5. **`_is_summary_message` 前缀匹配是否真的失效**（`web.py:309`）：取决于 `SummarizationMiddleware` 实际写入的 `additional_kwargs` 与消息内容格式。验证方法：跑一次触发摘要的长对话，检查回放是否出现摘要文本。
6. **`interrupt_on={"delete": True}` 中 `delete` 工具的来源**（`agent_factory.py:80`）：`agent_tools.py` 未定义，推测来自 deepagents 内置工具集，未在本次可读文件中确认。
7. **`waitForPaint` 的竞态是否真会卡住**（`app.js:59`）：时序问题，需浏览器实测或加日志。
8. **`AsyncConnectionPool` 的默认 `max_size`**（`web.py:152`）：未显式配置，默认值取决于 psycopg_pool 版本，高并发表现需压测。

---

## 六、压缩版结论

> **必修（阻断级）**：B1（Cookie/CSRF）、B2（异常伪装）、B3（SSE 解析）、B4（中断状态机）、**N1（`snapshot.values` 无 None 保护，常规操作即触发）**。
> **该排期（重要）**：I1、I3–I11、**N2（lifespan 窗口 500）**、**N3（`done` 未重置 `answerTarget`，B4 的延伸）**；其中 I3（`Path.cwd()` 与 `project_root` 不一致）与 I5（会话创建竞态）是明确的正确性缺陷，I2 会破坏 README 承诺的 Web 用法。
> **已部分修复**：B5（`/memories` 无尾斜杠已修，TOCTOU 未修）、I2（CLI 侧可用，Web 侧仍崩）、M1（有 scheme 前缀，无参数记录）、M5（有 detail，无 status）。
> **可延后**：M1–M10、O1–O10、N4–N11。
> **先验证再动手**：§五 8 条不确定项——尤其第 1、2、3 条，它们分别决定 I1、I8、N1 的真实严重度。

---

## 附：与相关文档的分工

| 文档 | 覆盖范围 | 本文与之的关系 |
|---|---|---|
| `/doc/code-review-deepagent-app.md` | 会话 7 首轮审查：B1–B5、I1–I11、M1–M10、O1–O10 共 36 条 | **本文的复核对象**。本文逐条复核其状态，并新增 N1–N11；两文对照可看出「哪些问题被采纳了」 |
| `/doc/反者道之动解析.md` | 《道德经》文本本体、版本系统、核心思想、诠释史 | 无内容关联，仅同处 `/doc/` 目录 |
| `/doc/道德经索引.md` | 81 章逐章索引 | 同上 |
| `/doc/老子与道教关系.md` | 老子／道家／道教关系辨析 | 同上 |
| `/doc/道家人物关系.md` | 道家人物名单与归属可信度分级 | 同上 |
| `/doc/庄子.md` | 庄子其人／其书／其思想的文本分层与接受史 | 同上 |

> 说明：本文与首轮报告同属 `/doc/` 下的**工程类**文档。若后续还有工程类整理，建议另建 `/doc/engineering/` 子目录，避免与典籍知识库混放。

## 附：待补充

- [ ] B1 的具体修复补丁（Cookie 属性 + Origin 校验中间件）—— 首轮报告已列，仍未做
- [ ] B4 的前后端消息建模统一方案（服务端合并续写内容 vs 前端保留 `answerRendered`）—— 首轮报告已列，仍未做
- [ ] I3 的 root 注入改造（`Context` vs 工具闭包，两种方案对比）—— 首轮报告已列，仍未做
- [ ] §五 不确定项的运行时验证脚本（触发摘要、触发中断、并发同 thread_id、lifespan 窗口、空会话历史）—— 首轮报告已列，本轮新增第 3、4 项
- [ ] 依赖版本锁定方案（`uv lock` 或 `requirements.txt` 加范围约束）—— 首轮报告已列，仍未做
- [ ] **N1 的最小修复验证**：新建会话后不发消息直接请求历史接口，确认 `snapshot.values` 是否为 `None`
- [ ] **N4 的越权验证**：构造他人 `thread_id` 请求 `/api/chat`，确认 checkpointer 是否按 thread_id 全局唯一
- [ ] **修复模式复盘**：为何 36 条问题中 0 条完整修复、4 条只修了「最容易改的一半」——是排期问题、理解偏差，还是报告本身的可执行性不足
