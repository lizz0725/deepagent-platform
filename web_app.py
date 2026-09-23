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

from deep_agent_demo import (
    MCP_CONFIG,
    Context,
    MEMORY_DIR,
    MEMORY_PATHS,
    add_numbers,
    memory_namespace,
    move_file,
    project_status,
)
from deepagents import create_deep_agent
from deepagents.backends import CompositeBackend, FilesystemBackend, StoreBackend

load_dotenv()

DATABASE_URI = os.getenv(
    "POSTGRES_URI",
    "postgresql://deepagent:deepagent@localhost:5432/deepagent",
)
SESSION_COOKIE = "deepagent_session"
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


class NewConversationRequest(BaseModel):
    title: str | None = Field(default=None, max_length=120)


class ApprovalRequest(BaseModel):
    thread_id: str
    approved: bool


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
            """
        )
        await conn.commit()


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
                backend = CompositeBackend(
                    # Normal file paths are written to the project directory.
                    # Only /memories/ is routed to PostgreSQL long-term memory.
                    default=FilesystemBackend(root_dir=Path.cwd(), virtual_mode=True),
                    routes={
                        MEMORY_DIR: StoreBackend(namespace=memory_namespace),
                    },
                )
                agent = create_deep_agent(
                    model=__import__("models").deepseek_chat,
                    tools=[project_status, add_numbers, move_file, *mcp_tools],
                    backend=backend,
                    interrupt_on={"delete": True, "move_file": True},
                    memory=MEMORY_PATHS,
                    context_schema=Context,
                    checkpointer=checkpointer,
                    store=store,
                    system_prompt=(
                        "你是一个 Deep Agent web assistant。优先使用工具而不是猜测。"
                        "回答 LangChain、LangGraph、Deep Agents 问题时，优先使用 MCP 文档工具。"
                        "本地文件请直接使用项目内的虚拟路径，例如 /红楼梦索引.md；"
                        "不要使用 /Users/... 之类的绝对路径。"
                        "长期记忆按类型写入 /memories/profile.md、preferences.md、facts.md "
                        "或 conversation-summary.md，不要把所有记忆写入同一个文件。"
                    ),
                )
                app.state.runtime = Runtime(pool, agent, checkpointer, store)
                yield


app = FastAPI(title="Deep Agent Demo", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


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
        if getattr(message, "type", None) not in {"human", "ai"}:
            continue
        content = message.content
        if isinstance(content, list):
            content = "".join(
                str(block.get("text", ""))
                for block in content
                if isinstance(block, dict) and block.get("type") in {"text", "output_text"}
            )
        messages.append({"role": "user" if message.type == "human" else "agent", "content": str(content)})
    return messages


def _message_text(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            str(block.get("text", ""))
            for block in content
            if isinstance(block, dict)
            and block.get("type") in {"text", "output_text"}
        )
    return "" if content is None else str(content)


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
    )


def _stream_response(runtime: Runtime, payload: Any, thread_id: str, user_id: str) -> StreamingResponse:
    async def event_stream():
        interrupted = False
        try:
            async for chunk in runtime.agent.astream(
                payload,
                config={"configurable": {"thread_id": thread_id}},
                context=Context(user_id=user_id),
                stream_mode=["messages", "updates"],
                version="v2",
            ):
                if chunk.get("type") == "messages":
                    message, _metadata = chunk["data"]
                    if getattr(message, "type", None) != "AIMessageChunk":
                        continue
                    text = _message_text(message.content)
                    if text:
                        yield f"data: {json.dumps({'type': 'token', 'content': text}, ensure_ascii=False)}\n\n"
                elif chunk.get("type") == "updates":
                    update = chunk.get("data", {})
                    interrupts = update.get("__interrupt__", []) if isinstance(update, dict) else []
                    for interrupt in interrupts:
                        value = getattr(interrupt, "value", interrupt)
                        interrupted = True
                        yield f"data: {json.dumps({'type': 'approval', 'thread_id': thread_id, 'value': value}, ensure_ascii=False, default=str)}\n\n"
            if not interrupted:
                yield f"data: {json.dumps({'type': 'done', 'thread_id': thread_id}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'content': str(exc)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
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
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("web_app:app", host="127.0.0.1", port=8000, reload=False)
