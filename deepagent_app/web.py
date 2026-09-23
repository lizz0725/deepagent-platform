"""Minimal web UI for the Deep Agent demo."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import uuid4

from dotenv import load_dotenv
from fastapi import Cookie, Depends, FastAPI, HTTPException, Response
from fastapi.responses import FileResponse, StreamingResponse
from langgraph.types import Command
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from psycopg_pool import AsyncConnectionPool
from langchain.mcp import MCPAdapter
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.store.postgres import AsyncPostgresStore

from .models import deepseek_flash
from .agent_factory import build_deep_agent
from .agent_tools import Context, MCP_CONFIG

load_dotenv()

DATABASE_URI = os.getenv(
    "POSTGRES_URI",
    "postgresql://deepagent:deepagent@localhost:5432/deepagent",
)
SESSION_COOKIE = "deepagent_session"
ADMIN_SESSION_COOKIE = "deepagent_admin_session"
STATIC_DIR = Path(__file__).parent / "static"


@dataclass
class Runtime:
    pool: AsyncConnectionPool
    agent: Any
    checkpointer: AsyncPostgresSaver
    store: AsyncPostgresStore



class Credentials(BaseModel):
    # Keep usernames flexible for a demo (Chinese names are allowed too).
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=6, max_length=128)


class LoginCredentials(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    # Login should return a normal 401 for a wrong/short password instead of
    # rejecting the request before the endpoint runs.
    password: str = Field(min_length=1, max_length=128)


class ChatRequest(BaseModel):
    thread_id: str | None = None
    message: str = Field(min_length=1, max_length=20_000)
    thinking: bool = False


class ApprovalRequest(BaseModel):
    thread_id: str
    approved: bool
    thinking: bool = False


class QuestionResponse(BaseModel):
    thread_id: str
    answer: dict[str, Any]
    thinking: bool = False


class NewConversationRequest(BaseModel):
    title: str | None = Field(default=None, max_length=120)


class AdminLogin(BaseModel):
    username: str
    password: str


class ModelConfigRequest(BaseModel):
    provider: str
    model_name: str
    display_name: str
    api_key_ref: str | None = None
    config: dict[str, Any] = Field(default_factory=dict)
    enabled: bool = True


class McpConfigRequest(BaseModel):
    name: str
    transport: str
    endpoint: str | None = None
    command: str | None = None
    args: list[str] = Field(default_factory=list)
    tools: dict[str, bool] = Field(default_factory=dict)
    enabled: bool = True


class SkillConfigRequest(BaseModel):
    name: str
    path: str
    enabled: bool = True


def _password_hash(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def _password_matches(password: str, encoded: str) -> bool:
    try:
        scheme, salt_hex, digest_hex = encoded.split("$", 2)
        if scheme != "scrypt":
            return False
        actual = _password_hash(password, bytes.fromhex(salt_hex)).split("$", 2)[2]
        return hmac.compare_digest(actual, digest_hex)
    except (ValueError, TypeError):
        return False


def _session_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def _setup_app_tables(pool: AsyncConnectionPool) -> None:
    async with pool.connection() as conn:
        await conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_users (
                id UUID PRIMARY KEY,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS app_sessions (
                token_hash TEXT PRIMARY KEY,
                user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
                expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '30 days',
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS app_conversations (
                thread_id TEXT PRIMARY KEY,
                user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
                title TEXT NOT NULL DEFAULT '新会话',
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            CREATE INDEX IF NOT EXISTS app_conversations_user_updated_idx
                ON app_conversations(user_id, updated_at DESC);
            CREATE TABLE IF NOT EXISTS admin_users (
                id UUID PRIMARY KEY,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS admin_sessions (
                token_hash TEXT PRIMARY KEY,
                admin_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
                expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '7 days',
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS admin_model_configs (
                id UUID PRIMARY KEY,
                provider TEXT NOT NULL,
                model_name TEXT NOT NULL,
                display_name TEXT NOT NULL,
                api_key_ref TEXT,
                config JSONB NOT NULL DEFAULT '{}'::jsonb,
                enabled BOOLEAN NOT NULL DEFAULT true,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS admin_mcp_configs (
                id UUID PRIMARY KEY,
                name TEXT UNIQUE NOT NULL,
                transport TEXT NOT NULL,
                endpoint TEXT,
                command TEXT,
                args JSONB NOT NULL DEFAULT '[]'::jsonb,
                enabled BOOLEAN NOT NULL DEFAULT true,
                tools JSONB NOT NULL DEFAULT '{}'::jsonb,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS admin_skill_configs (
                id UUID PRIMARY KEY,
                name TEXT UNIQUE NOT NULL,
                path TEXT UNIQUE NOT NULL,
                enabled BOOLEAN NOT NULL DEFAULT true,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
            """
        )
        admin_username = os.getenv("ADMIN_USERNAME")
        admin_password = os.getenv("ADMIN_PASSWORD")
        if admin_username and admin_password:
            await conn.execute(
                "INSERT INTO admin_users (id, username, password_hash) VALUES (%s, %s, %s) ON CONFLICT (username) DO NOTHING",
                (uuid4(), admin_username, _password_hash(admin_password)),
            )
        await conn.commit()


async def _current_admin(session: str | None = Cookie(default=None, alias=ADMIN_SESSION_COOKIE)) -> dict[str, Any]:
    runtime: Runtime = app.state.runtime
    if not session:
        raise HTTPException(status_code=401, detail="请先登录管理员后台")
    async with runtime.pool.connection() as conn:
        row = await conn.execute(
            "SELECT id, username FROM admin_users WHERE id = (SELECT admin_id FROM admin_sessions WHERE token_hash = %s AND expires_at > now())",
            (_session_hash(session),),
        )
        admin = await row.fetchone()
    if not admin:
        raise HTTPException(status_code=401, detail="管理员登录已失效")
    return {"id": str(admin[0]), "username": admin[1]}


async def _current_user(session: str | None = Cookie(default=None, alias=SESSION_COOKIE)) -> dict[str, Any]:
    runtime: Runtime = app.state.runtime
    if not session:
        raise HTTPException(status_code=401, detail="请先登录")
    async with runtime.pool.connection() as conn:
        row = await conn.execute(
            """
            SELECT u.id, u.username
            FROM app_sessions s
            JOIN app_users u ON u.id = s.user_id
            WHERE s.token_hash = %s AND s.expires_at > now()
            """,
            (_session_hash(session),),
        )
        user = await row.fetchone()
    if not user:
        raise HTTPException(status_code=401, detail="登录已失效，请重新登录")
    return {"id": str(user[0]), "username": user[1]}


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with AsyncConnectionPool(DATABASE_URI, open=False) as pool:
        await pool.open()
        await _setup_app_tables(pool)
        async with MCPAdapter(MCP_CONFIG) as adapter:
            mcp_tools = await adapter.list_tools()
            async with (
                AsyncPostgresSaver.from_conn_string(DATABASE_URI) as checkpointer,
                AsyncPostgresStore.from_conn_string(DATABASE_URI) as store,
            ):
                await checkpointer.setup()
                await store.setup()
                agent = build_deep_agent(
                    model=deepseek_flash,
                    checkpointer=checkpointer,
                    store=store,
                    mcp_tools=mcp_tools,
                )
                app.state.runtime = Runtime(pool, agent, checkpointer, store)
                yield


app = FastAPI(title="Deep Agent Demo", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/admin")
async def admin_page():
    return FileResponse(STATIC_DIR / "admin.html")


@app.post("/api/admin/login")
async def admin_login(request: AdminLogin, response: Response):
    runtime: Runtime = app.state.runtime
    async with runtime.pool.connection() as conn:
        row = await conn.execute("SELECT id, username, password_hash FROM admin_users WHERE username = %s", (request.username,))
        admin = await row.fetchone()
        if not admin or not _password_matches(request.password, admin[2]):
            raise HTTPException(status_code=401, detail="管理员账号或密码错误")
        token = secrets.token_urlsafe(32)
        await conn.execute("INSERT INTO admin_sessions (token_hash, admin_id) VALUES (%s, %s)", (_session_hash(token), admin[0]))
        await conn.commit()
    response.set_cookie(ADMIN_SESSION_COOKIE, token, httponly=True, samesite="lax", max_age=7 * 86400)
    return {"username": admin[1]}


@app.post("/api/admin/logout")
async def admin_logout(response: Response, session: str | None = Cookie(default=None, alias=ADMIN_SESSION_COOKIE)):
    if session:
        async with app.state.runtime.pool.connection() as conn:
            await conn.execute("DELETE FROM admin_sessions WHERE token_hash = %s", (_session_hash(session),))
            await conn.commit()
    response.delete_cookie(ADMIN_SESSION_COOKIE)
    return {"ok": True}


@app.get("/api/admin/models")
async def admin_models(admin=Depends(_current_admin)):
    async with app.state.runtime.pool.connection() as conn:
        rows = await conn.execute("SELECT id, provider, model_name, display_name, api_key_ref, config, enabled FROM admin_model_configs ORDER BY created_at DESC")
        return {"items": [dict(zip(("id", "provider", "model_name", "display_name", "api_key_ref", "config", "enabled"), row)) for row in await rows.fetchall()]}


@app.post("/api/admin/models")
async def create_admin_model(request: ModelConfigRequest, admin=Depends(_current_admin)):
    async with app.state.runtime.pool.connection() as conn:
        await conn.execute("INSERT INTO admin_model_configs (id, provider, model_name, display_name, api_key_ref, config) VALUES (%s,%s,%s,%s,%s,%s)", (uuid4(), request.provider, request.model_name, request.display_name, request.api_key_ref, json.dumps(request.config)))
        await conn.commit()
    return {"ok": True}


@app.get("/api/admin/mcps")
async def admin_mcps(admin=Depends(_current_admin)):
    async with app.state.runtime.pool.connection() as conn:
        rows = await conn.execute("SELECT id, name, transport, endpoint, command, args, tools, enabled FROM admin_mcp_configs ORDER BY created_at DESC")
        return {"items": [dict(zip(("id", "name", "transport", "endpoint", "command", "args", "tools", "enabled"), row)) for row in await rows.fetchall()]}


@app.post("/api/admin/mcps")
async def create_admin_mcp(request: McpConfigRequest, admin=Depends(_current_admin)):
    async with app.state.runtime.pool.connection() as conn:
        await conn.execute("INSERT INTO admin_mcp_configs (id, name, transport, endpoint, command, args, tools) VALUES (%s,%s,%s,%s,%s,%s,%s)", (uuid4(), request.name, request.transport, request.endpoint, request.command, json.dumps(request.args), json.dumps(request.tools)))
        await conn.commit()
    return {"ok": True}


@app.get("/api/admin/skills")
async def admin_skills(admin=Depends(_current_admin)):
    root = Path.cwd() / "skills"
    items = []
    for skill_file in sorted(root.glob("*/SKILL.md")) if root.is_dir() else []:
        items.append({"name": skill_file.parent.name, "path": str(skill_file.parent.relative_to(Path.cwd())), "enabled": True})
    return {"items": items}


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.post("/api/register")
async def register(credentials: Credentials, response: Response):
    runtime: Runtime = app.state.runtime
    user_id = uuid4()
    async with runtime.pool.connection() as conn:
        try:
            await conn.execute(
                "INSERT INTO app_users (id, username, password_hash) VALUES (%s, %s, %s)",
                (user_id, credentials.username, _password_hash(credentials.password)),
            )
            await conn.commit()
        except Exception:
            await conn.rollback()
            raise HTTPException(status_code=409, detail="用户名已存在")
    return await _login_user(response, str(user_id), credentials.username)


async def _login_user(response: Response, user_id: str, username: str):
    token = secrets.token_urlsafe(32)
    runtime: Runtime = app.state.runtime
    async with runtime.pool.connection() as conn:
        await conn.execute(
            "INSERT INTO app_sessions (token_hash, user_id) VALUES (%s, %s)",
            (_session_hash(token), user_id),
        )
        await conn.commit()
    response.set_cookie(SESSION_COOKIE, token, httponly=True, samesite="lax", max_age=30 * 86400)
    return {"username": username}


@app.post("/api/login")
async def login(credentials: LoginCredentials, response: Response):
    runtime: Runtime = app.state.runtime
    async with runtime.pool.connection() as conn:
        result = await conn.execute(
            "SELECT id, username, password_hash FROM app_users WHERE username = %s",
            (credentials.username,),
        )
        user = await result.fetchone()
    if not user or not _password_matches(credentials.password, user[2]):
        raise HTTPException(status_code=401, detail="用户名或密码错误")
    return await _login_user(response, str(user[0]), user[1])


@app.post("/api/logout")
async def logout(response: Response, session: str | None = Cookie(default=None, alias=SESSION_COOKIE)):
    runtime: Runtime = app.state.runtime
    if session:
        async with runtime.pool.connection() as conn:
            await conn.execute("DELETE FROM app_sessions WHERE token_hash = %s", (_session_hash(session),))
            await conn.commit()
    response.delete_cookie(SESSION_COOKIE)
    return {"ok": True}


@app.get("/api/me")
async def me(user=Depends(_current_user)):
    return user


@app.get("/api/conversations")
async def conversations(user=Depends(_current_user)):
    runtime: Runtime = app.state.runtime
    async with runtime.pool.connection() as conn:
        result = await conn.execute(
            """
            SELECT thread_id, title, created_at, updated_at
            FROM app_conversations
            WHERE user_id = %s
            ORDER BY updated_at DESC
            """,
            (user["id"],),
        )
        rows = await result.fetchall()
    return [
        {"thread_id": r[0], "title": r[1], "created_at": r[2], "updated_at": r[3]}
        for r in rows
    ]


@app.post("/api/conversations")
async def new_conversation(request: NewConversationRequest | None = None, user=Depends(_current_user)):
    runtime: Runtime = app.state.runtime
    thread_id = f"{user['id']}-{uuid4()}"
    title = (request.title if request else None) or "新会话"
    async with runtime.pool.connection() as conn:
        await conn.execute(
            "INSERT INTO app_conversations (thread_id, user_id, title) VALUES (%s, %s, %s)",
            (thread_id, user["id"], title),
        )
        await conn.commit()
    return {"thread_id": thread_id, "title": title}


@app.get("/api/conversations/{thread_id}/messages")
async def conversation_messages(thread_id: str, user=Depends(_current_user)):
    runtime: Runtime = app.state.runtime
    async with runtime.pool.connection() as conn:
        result = await conn.execute(
            "SELECT 1 FROM app_conversations WHERE thread_id = %s AND user_id = %s",
            (thread_id, user["id"]),
        )
        if not await result.fetchone():
            raise HTTPException(status_code=404, detail="会话不存在")

    snapshot = await runtime.agent.aget_state(
        {"configurable": {"thread_id": thread_id}}
    )
    messages = []
    for message in snapshot.values.get("messages", []):
        if _is_summary_message(message):
            continue
        if getattr(message, "type", None) not in {"human", "ai"}:
            continue
        reasoning, text = _message_parts_from_message(message)
        messages.append({
            "role": "user" if message.type == "human" else "agent",
            "content": text,
            "reasoning": reasoning,
        })
    return messages


def _is_summary_message(message: Any) -> bool:
    if (getattr(message, "additional_kwargs", {}) or {}).get("lc_source") == "summarization":
        return True
    content = getattr(message, "content", "")
    return isinstance(content, str) and content.startswith("Here is a summary of the conversation to date:")


def _message_parts(content: object) -> tuple[str, str]:
    """Return (reasoning, visible_text) from a model message content value."""
    if isinstance(content, str):
        return "", content
    if isinstance(content, list):
        reasoning: list[str] = []
        text: list[str] = []
        for block in content:
            if not isinstance(block, dict):
                continue
            block_type = block.get("type")
            value = block.get("reasoning", block.get("text", ""))
            if block_type == "reasoning":
                reasoning.append(str(value))
            elif block_type in {"text", "output_text"}:
                text.append(str(value))
        return "".join(reasoning), "".join(text)
    return "", "" if content is None else str(content)


def _message_parts_from_message(message: Any) -> tuple[str, str]:
    reasoning, text = _message_parts(message.content)
    if not reasoning:
        reasoning = str((getattr(message, "additional_kwargs", {}) or {}).get("reasoning_content", ""))
    return reasoning, text


@app.post("/api/chat")
async def chat(request: ChatRequest, user=Depends(_current_user)):
    runtime: Runtime = app.state.runtime
    thread_id = request.thread_id or f"{user['id']}-{uuid4()}"
    async with runtime.pool.connection() as conn:
        result = await conn.execute(
            "SELECT title FROM app_conversations WHERE thread_id = %s AND user_id = %s",
            (thread_id, user["id"]),
        )
        conversation = await result.fetchone()
        if not conversation:
            await conn.execute(
                "INSERT INTO app_conversations (thread_id, user_id, title) VALUES (%s, %s, %s)",
                (thread_id, user["id"], request.message[:40]),
            )
        else:
            await conn.execute(
                "UPDATE app_conversations SET updated_at = now() WHERE thread_id = %s AND user_id = %s",
                (thread_id, user["id"]),
            )
        await conn.commit()

    return _stream_response(
        runtime,
        {"messages": [{"role": "user", "content": request.message}]},
        thread_id,
        user["id"],
        request.thinking,
    )


def _contains_summary_marker(value: Any) -> bool:
    if isinstance(value, dict):
        if value.get("lc_source") == "summarization":
            return True
        return any(_contains_summary_marker(item) for item in value.values())
    if isinstance(value, (list, tuple)):
        return any(_contains_summary_marker(item) for item in value)
    if (getattr(value, "additional_kwargs", {}) or {}).get("lc_source") == "summarization":
        return True
    return False


def _stream_response(
    runtime: Runtime,
    payload: Any,
    thread_id: str,
    user_id: str,
    thinking: bool,
) -> StreamingResponse:
    agent = runtime.agent
    thinking = False  # Globally disabled to avoid reasoning-token overhead.
    async def event_stream():
        interrupted = False
        summary_notified = False
        seen_tool_calls: set[str] = set()
        try:
            async for chunk in agent.astream(
                payload,
                config={"configurable": {"thread_id": thread_id, "thinking": thinking}},
                context=Context(user_id=user_id, thinking=thinking),
                stream_mode=["messages", "updates"],
                version="v2",
                extra_body={
                    "thinking": {
                        "type": "enabled" if thinking else "disabled"
                    }
                },
            ):
                if chunk.get("type") == "messages":
                    message, metadata = chunk["data"]
                    # The summarizer itself also emits model stream chunks. Do not
                    # forward those internal summary tokens as the assistant reply.
                    if _contains_summary_marker(metadata):
                        continue
                    if getattr(message, "type", None) == "AIMessageChunk":
                        for call in getattr(message, "tool_call_chunks", []) or []:
                            tool_id = call.get("id") or call.get("name")
                            if tool_id and tool_id not in seen_tool_calls:
                                seen_tool_calls.add(tool_id)
                                yield f"data: {json.dumps({'type': 'tool', 'phase': 'start', 'tool_id': tool_id, 'name': call.get('name') or '工具调用'}, ensure_ascii=False)}\n\n"
                        reasoning, text = _message_parts_from_message(message)
                    elif getattr(message, "type", None) == "tool":
                        tool_id = getattr(message, "tool_call_id", None) or getattr(message, "id", None) or f"result-{len(seen_tool_calls)}"
                        seen_tool_calls.add(tool_id)
                        result = message.content if isinstance(message.content, str) else str(message.content)
                        yield f"data: {json.dumps({'type': 'tool', 'phase': 'result', 'tool_id': tool_id, 'name': getattr(message, 'name', None) or '工具结果', 'content': result}, ensure_ascii=False)}\n\n"
                        continue
                    else:
                        continue
                    if reasoning:
                        yield f"data: {json.dumps({'type': 'reasoning', 'content': reasoning}, ensure_ascii=False)}\n\n"
                    if text:
                        yield f"data: {json.dumps({'type': 'token', 'content': text}, ensure_ascii=False)}\n\n"
                    continue
                elif chunk.get("type") == "updates":
                    update = chunk.get("data", {})
                    if not summary_notified and _contains_summary_marker(update):
                        summary_notified = True
                        yield f"data: {json.dumps({'type': 'summary', 'content': '已自动整理较早的对话内容'}, ensure_ascii=False)}\n\n"
                    interrupts = update.get("__interrupt__", []) if isinstance(update, dict) else []
                    for interrupt in interrupts:
                        value = getattr(interrupt, "value", interrupt)
                        interrupted = True
                        event_type = "question" if isinstance(value, dict) and value.get("type") == "question" else "approval"
                        yield f"data: {json.dumps({'type': event_type, 'thread_id': thread_id, 'value': value}, ensure_ascii=False, default=str)}\n\n"
            if not interrupted:
                yield f"data: {json.dumps({'type': 'done', 'thread_id': thread_id}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'content': str(exc)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/chat/question-resume")
async def resume_question(request: QuestionResponse, user=Depends(_current_user)):
    runtime: Runtime = app.state.runtime
    async with runtime.pool.connection() as conn:
        result = await conn.execute(
            "SELECT 1 FROM app_conversations WHERE thread_id = %s AND user_id = %s",
            (request.thread_id, user["id"]),
        )
        if not await result.fetchone():
            raise HTTPException(status_code=404, detail="会话不存在")
    return _stream_response(
        runtime,
        Command(resume=request.answer),
        request.thread_id,
        user["id"],
        request.thinking,
    )


@app.post("/api/chat/resume")
async def resume_chat(request: ApprovalRequest, user=Depends(_current_user)):
    runtime: Runtime = app.state.runtime
    async with runtime.pool.connection() as conn:
        result = await conn.execute(
            "SELECT 1 FROM app_conversations WHERE thread_id = %s AND user_id = %s",
            (request.thread_id, user["id"]),
        )
        if not await result.fetchone():
            raise HTTPException(status_code=404, detail="会话不存在")
    return _stream_response(
        runtime,
        Command(resume={"decisions": [{"type": "approve" if request.approved else "reject"}]}),
        request.thread_id,
        user["id"],
        request.thinking,
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000, reload=False)
