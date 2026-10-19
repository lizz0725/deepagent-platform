"""FastAPI entrypoint for the versioned Deep Agent platform."""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import os
import secrets
import zipfile
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal
from uuid import UUID, uuid4

from dotenv import load_dotenv
from fastapi import Cookie, Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from ag_ui.core import RunAgentInput, RunErrorEvent
from ag_ui.encoder import EventEncoder
from ag_ui_langgraph import LangGraphAgent
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.errors import GraphRecursionError
from langgraph.store.postgres import AsyncPostgresStore
from langgraph.types import Command
from psycopg_pool import AsyncConnectionPool
from pydantic import BaseModel, Field, field_validator

from .agent_runtime import AgentRuntimeManager
from .agent_tools import Context
from .model_factory import PROVIDER_CATALOG, list_provider_models, query_balance, test_model
from .mcp_registry import check_and_persist_mcp
from .platform_config import AgentWriteRequest, public_agent
from .platform_repository import PlatformRepository

load_dotenv()

DATABASE_URI = os.getenv("POSTGRES_URI", "postgresql://deepagent:deepagent@localhost:5432/deepagent")
SESSION_COOKIE = "deepagent_session"
ADMIN_SESSION_COOKIE = "deepagent_admin_session"
PROJECT_ROOT = Path(__file__).resolve().parent.parent
STATIC_DIR = Path(__file__).parent / "static"


@dataclass
class Runtime:
    pool: AsyncConnectionPool
    repository: PlatformRepository
    agents: AgentRuntimeManager
    checkpointer: AsyncPostgresSaver
    store: AsyncPostgresStore


class Credentials(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=6, max_length=128)


class LoginCredentials(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


class ChatRequest(BaseModel):
    thread_id: str | None = None
    agent_id: str | None = None
    message: str = Field(min_length=1, max_length=20_000)
    thinking: bool = False


class ApprovalRequest(BaseModel):
    thread_id: str
    approved: bool | None = None
    decision: str | None = None
    edited_action: dict[str, Any] | None = None
    thinking: bool = False


class QuestionResponse(BaseModel):
    thread_id: str
    answer: dict[str, Any]
    thinking: bool = False


class NewConversationRequest(BaseModel):
    agent_id: str
    title: str | None = Field(default=None, max_length=120)


class AdminLogin(BaseModel):
    username: str
    password: str


class ResourceStatusRequest(BaseModel):
    enabled: bool


class ModelConfigRequest(BaseModel):
    # Used only by the model discovery action when editing an existing model.
    # The API key itself is deliberately never sent back to the browser.
    model_id: str | None = None
    provider: str
    model_name: str = Field(min_length=1, max_length=200)
    display_name: str = Field(min_length=1, max_length=200)
    base_url: str | None = None
    api_key: str | None = Field(default=None, max_length=2_000)
    # Kept for existing API clients that use env references. New UI flows use
    # api_key and the repository encrypts it before persistence.
    api_key_ref: str | None = None
    config: dict[str, Any] = Field(default_factory=dict)
    enabled: bool = True


class McpConfigRequest(BaseModel):
    name: str
    transport: str = "http"
    endpoint: str | None = None
    command: str | None = None
    args: list[str] = Field(default_factory=list)
    timeout_ms: int = Field(default=30_000, ge=1_000, le=300_000)
    headers: dict[str, str] = Field(default_factory=dict)
    enabled: bool = True


class SkillConfigRequest(BaseModel):
    name: str
    path: str
    description: str = ""
    trigger: str = ""
    version: str = "1.0.0"
    content: str | None = None
    enabled: bool = True


class McpToolGrant(BaseModel):
    mcp_id: UUID
    tool_key: str = Field(min_length=1, max_length=200)


class PermissionGroupWriteRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    enabled: bool = True
    group_type: Literal["capability", "agent_access"] = "capability"
    # Direct user grants coexist with group grants inherited from departments
    # and roles. Omission preserves current direct memberships.
    user_ids: list[UUID] | None = None
    role_ids: list[UUID] = Field(default_factory=list)
    department_ids: list[UUID] = Field(default_factory=list)
    skill_ids: list[UUID] = Field(default_factory=list)
    mcp_tools: list[McpToolGrant] = Field(default_factory=list)
    agent_ids: list[UUID] = Field(default_factory=list)

    @field_validator("name")
    @classmethod
    def nonblank_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("权限组名称不能为空")
        return value.strip()

    @field_validator("user_ids", "skill_ids", "agent_ids")
    @classmethod
    def unique_ids(cls, values: list[UUID] | None) -> list[UUID] | None:
        return list(dict.fromkeys(values)) if values is not None else None


class OrganizationResourceWriteRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    enabled: bool = True

    @field_validator("name")
    @classmethod
    def nonblank_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("名称不能为空")
        return value.strip()

class UserOrganizationRequest(BaseModel):
    department_id: UUID | None = None
    role_ids: list[UUID] = Field(default_factory=list)

    @field_validator("role_ids")
    @classmethod
    def unique_role_ids(cls, values: list[UUID]) -> list[UUID]:
        return list(dict.fromkeys(values))


class UserPermissionGroupsRequest(BaseModel):
    group_ids: list[UUID] = Field(default_factory=list)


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


async def _setup_auth_tables(pool: AsyncConnectionPool) -> None:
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
        result = await conn.execute(
            "SELECT id, username FROM admin_users WHERE id = (SELECT admin_id FROM admin_sessions WHERE token_hash = %s AND expires_at > now())",
            (_session_hash(session),),
        )
        admin = await result.fetchone()
    if not admin:
        raise HTTPException(status_code=401, detail="管理员登录已失效")
    return {"id": str(admin[0]), "username": admin[1]}


async def _current_user(session: str | None = Cookie(default=None, alias=SESSION_COOKIE)) -> dict[str, Any]:
    runtime: Runtime = app.state.runtime
    if not session:
        raise HTTPException(status_code=401, detail="请先登录")
    async with runtime.pool.connection() as conn:
        result = await conn.execute(
            """
            SELECT u.id, u.username FROM app_sessions s
            JOIN app_users u ON u.id = s.user_id
            WHERE s.token_hash = %s AND s.expires_at > now()
            """,
            (_session_hash(session),),
        )
        user = await result.fetchone()
    if not user:
        raise HTTPException(status_code=401, detail="登录已失效，请重新登录")
    return {"id": str(user[0]), "username": user[1]}


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with AsyncConnectionPool(DATABASE_URI, open=False) as pool:
        await pool.open()
        await _setup_auth_tables(pool)
        repository = PlatformRepository(pool, PROJECT_ROOT)
        await repository.setup()
        async with (
            AsyncPostgresSaver.from_conn_string(DATABASE_URI) as checkpointer,
            AsyncPostgresStore.from_conn_string(DATABASE_URI) as store,
        ):
            await checkpointer.setup()
            await store.setup()
            app.state.runtime = Runtime(
                pool=pool,
                repository=repository,
                agents=AgentRuntimeManager(repository, checkpointer=checkpointer, store=store, project_root=PROJECT_ROOT),
                checkpointer=checkpointer,
                store=store,
            )
            yield


app = FastAPI(title="Deep Agent Platform", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/admin")
async def admin_page():
    return FileResponse(STATIC_DIR / "app" / "index.html")


@app.post("/api/admin/login")
async def admin_login(request: AdminLogin, response: Response):
    runtime: Runtime = app.state.runtime
    async with runtime.pool.connection() as conn:
        result = await conn.execute("SELECT id, username, password_hash FROM admin_users WHERE username = %s", (request.username,))
        admin = await result.fetchone()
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


@app.get("/api/agents")
async def list_user_agents(user=Depends(_current_user)):
    return {"items": await app.state.runtime.repository.list_user_agents(user["id"])}


@app.get("/api/agents/{agent_id}")
async def get_user_agent(agent_id: str, user=Depends(_current_user)):
    if not await app.state.runtime.repository.can_access_agent(user["id"], agent_id):
        raise HTTPException(status_code=404, detail="智能体不存在或无权访问")
    record = await app.state.runtime.repository.get_agent(agent_id, published_only=True)
    if not record:
        raise HTTPException(status_code=404, detail="智能体不存在或已下线")
    return public_agent(record)


@app.post("/api/agents/{agent_id}/refresh")
async def refresh_user_agent(agent_id: str, user=Depends(_current_user)):
    try:
        handle = await app.state.runtime.agents.refresh(agent_id, user_id=user["id"])
    except (KeyError, RuntimeError, ValueError, PermissionError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"agent_id": agent_id, "version": handle.version, "runtime_key": handle.runtime_key, "health": handle.health}


@app.get("/api/admin/providers")
async def providers(admin=Depends(_current_admin)):
    return {"items": PROVIDER_CATALOG}


@app.get("/api/admin/agents")
async def admin_agents(admin=Depends(_current_admin)):
    return {"items": await app.state.runtime.repository.list_agents()}


@app.get("/api/admin/agents/{agent_id}")
async def admin_agent(agent_id: str, admin=Depends(_current_admin)):
    record = await app.state.runtime.repository.get_agent(agent_id)
    if not record:
        raise HTTPException(status_code=404, detail="智能体不存在")
    return record


@app.get("/api/admin/agents/{agent_id}/versions")
async def admin_agent_versions(agent_id: str, admin=Depends(_current_admin)):
    try:
        return {"items": await app.state.runtime.repository.list_agent_versions(agent_id)}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/admin/agents/{agent_id}/versions/{version}")
async def clean_admin_agent_version(agent_id: str, version: int, admin=Depends(_current_admin)):
    try:
        result = await app.state.runtime.repository.clean_agent_version(agent_id, version)
        app.state.runtime.agents.invalidate(agent_id)
        return result
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.post("/api/admin/agents")
async def create_admin_agent(request: AgentWriteRequest, admin=Depends(_current_admin)):
    try:
        return await app.state.runtime.repository.save_agent(request)
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.put("/api/admin/agents/{agent_id}")
async def update_admin_agent(agent_id: str, request: AgentWriteRequest, admin=Depends(_current_admin)):
    try:
        return await app.state.runtime.repository.save_agent(request, agent_id)
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.post("/api/admin/agents/{agent_id}/publish")
async def publish_admin_agent(agent_id: str, request: dict[str, Any] | None = None, admin=Depends(_current_admin)):
    try:
        record = await app.state.runtime.repository.publish_agent(agent_id, (request or {}).get("expected_version"))
        app.state.runtime.agents.invalidate(agent_id)
        return record
    except (ValueError, KeyError, RuntimeError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.post("/api/admin/agents/{agent_id}/status")
async def set_admin_agent_status(agent_id: str, request: ResourceStatusRequest, admin=Depends(_current_admin)):
    try:
        return await app.state.runtime.repository.set_agent_status(agent_id, "published" if request.enabled else "disabled")
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/api/admin/models")
async def admin_models(admin=Depends(_current_admin)):
    return {"items": await app.state.runtime.repository.list_models()}


@app.post("/api/admin/models")
async def create_admin_model(request: ModelConfigRequest, admin=Depends(_current_admin)):
    return await app.state.runtime.repository.save_model(request.model_dump())


@app.put("/api/admin/models/{model_id}")
async def update_admin_model(model_id: str, request: ModelConfigRequest, admin=Depends(_current_admin)):
    return await app.state.runtime.repository.save_model(request.model_dump(), model_id)


@app.delete("/api/admin/models/{model_id}")
async def delete_admin_model(model_id: str, admin=Depends(_current_admin)):
    try:
        await app.state.runtime.repository.delete_model(model_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True}


@app.post("/api/admin/models/load")
async def load_models(request: ModelConfigRequest, admin=Depends(_current_admin)):
    try:
        api_key_ref = request.api_key or request.api_key_ref
        base_url = request.base_url
        if not api_key_ref and request.model_id:
            stored = await app.state.runtime.repository.get_model(request.model_id)
            if not stored:
                raise HTTPException(status_code=404, detail="模型不存在")
            if stored.get("provider") != request.provider:
                raise HTTPException(status_code=409, detail="模型供应商已变更，请重新填写 API Key")
            api_key_ref = stored.get("api_key_ref")
            base_url = base_url or stored.get("base_url")
            config = request.config or stored.get("config") or {}
        else:
            config = request.config or {}
        return {
            "items": await list_provider_models(
                request.provider,
                base_url=base_url,
                api_key_ref=api_key_ref,
                config=config,
            )
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"加载模型列表失败：{exc}") from exc


@app.post("/api/admin/models/{model_id}/test")
async def test_admin_model(model_id: str, admin=Depends(_current_admin)):
    record = await app.state.runtime.repository.get_model(model_id)
    if not record:
        raise HTTPException(status_code=404, detail="模型不存在")
    if not record.get("model_name"):
        raise HTTPException(status_code=422, detail="请先填写模型 ID，例如 qwen-plus，再进行连通性测试")
    try:
        return await test_model(record)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"模型连通性测试失败：{exc}") from exc


@app.post("/api/admin/models/{model_id}/balance")
async def balance_admin_model(model_id: str, admin=Depends(_current_admin)):
    record = await app.state.runtime.repository.get_model(model_id)
    if not record:
        raise HTTPException(status_code=404, detail="模型不存在")
    try:
        return await query_balance(record)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"余额查询失败：{exc}") from exc


@app.get("/api/admin/mcps")
async def admin_mcps(admin=Depends(_current_admin)):
    return {"items": await app.state.runtime.repository.list_mcps()}


@app.post("/api/admin/mcps")
async def create_admin_mcp(request: McpConfigRequest, admin=Depends(_current_admin)):
    return await app.state.runtime.repository.save_mcp(request.model_dump())


@app.put("/api/admin/mcps/{mcp_id}")
async def update_admin_mcp(mcp_id: str, request: McpConfigRequest, admin=Depends(_current_admin)):
    return await app.state.runtime.repository.save_mcp(request.model_dump(), mcp_id)


@app.post("/api/admin/mcps/{mcp_id}/discover")
async def discover_admin_mcp(mcp_id: str, admin=Depends(_current_admin)):
    try:
        return await check_and_persist_mcp(app.state.runtime.repository, mcp_id)
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"MCP 验证失败：{exc}") from exc


@app.get("/api/admin/skills")
async def admin_skills(admin=Depends(_current_admin)):
    return {"items": await app.state.runtime.repository.list_skills()}


@app.get("/api/admin/users")
async def admin_users(admin=Depends(_current_admin)):
    return {"items": await app.state.runtime.repository.list_app_users()}


@app.put("/api/admin/users/{user_id}/organization")
async def update_admin_user_organization(
    user_id: UUID,
    request: UserOrganizationRequest,
    admin=Depends(_current_admin),
):
    try:
        result = await app.state.runtime.repository.set_user_organization(
            str(user_id), str(request.department_id) if request.department_id else None,
            [str(role_id) for role_id in request.role_ids],
        )
        app.state.runtime.agents.invalidate_all()
        return result
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        from psycopg import IntegrityError
        if isinstance(exc, IntegrityError):
            raise HTTPException(status_code=409, detail="用户、部门或角色关联无效") from exc
        raise


@app.get("/api/admin/departments")
async def admin_departments(admin=Depends(_current_admin)):
    return {"items": await app.state.runtime.repository.list_departments()}


@app.get("/api/admin/roles")
async def admin_roles(admin=Depends(_current_admin)):
    return {"items": await app.state.runtime.repository.list_roles()}


async def _save_admin_organization_resource(kind: str, resource_id: UUID | None, request: OrganizationResourceWriteRequest):
    try:
        result = await app.state.runtime.repository.save_organization_resource(
            kind, request.model_dump(exclude_unset=True), str(resource_id) if resource_id else None
        )
        app.state.runtime.agents.invalidate_all()
        return result
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        from psycopg import IntegrityError
        if isinstance(exc, IntegrityError):
            raise HTTPException(status_code=409, detail="名称重复或关联的权限组无效") from exc
        raise


@app.post("/api/admin/departments")
async def create_admin_department(request: OrganizationResourceWriteRequest, admin=Depends(_current_admin)):
    return await _save_admin_organization_resource("department", None, request)


@app.put("/api/admin/departments/{department_id}")
async def update_admin_department(department_id: UUID, request: OrganizationResourceWriteRequest, admin=Depends(_current_admin)):
    return await _save_admin_organization_resource("department", department_id, request)


@app.post("/api/admin/roles")
async def create_admin_role(request: OrganizationResourceWriteRequest, admin=Depends(_current_admin)):
    return await _save_admin_organization_resource("role", None, request)


@app.put("/api/admin/roles/{role_id}")
async def update_admin_role(role_id: UUID, request: OrganizationResourceWriteRequest, admin=Depends(_current_admin)):
    return await _save_admin_organization_resource("role", role_id, request)


async def _delete_admin_organization_resource(kind: str, resource_id: UUID):
    try:
        await app.state.runtime.repository.delete_organization_resource(kind, str(resource_id))
        app.state.runtime.agents.invalidate_all()
        return {"ok": True}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/admin/departments/{department_id}")
async def delete_admin_department(department_id: UUID, admin=Depends(_current_admin)):
    return await _delete_admin_organization_resource("department", department_id)


@app.delete("/api/admin/roles/{role_id}")
async def delete_admin_role(role_id: UUID, admin=Depends(_current_admin)):
    return await _delete_admin_organization_resource("role", role_id)


@app.get("/api/admin/permission-groups")
async def admin_permission_groups(admin=Depends(_current_admin)):
    repository = app.state.runtime.repository
    return {
        "items": await repository.list_permission_groups(),
        "users": await repository.list_app_users(),
        "roles": await repository.list_roles(),
        "departments": await repository.list_departments(),
        "agents": await repository.list_agents(),
        "skills": await repository.list_skills(),
        "mcps": await repository.list_mcps(),
    }


@app.post("/api/admin/permission-groups")
async def create_admin_permission_group(request: PermissionGroupWriteRequest, admin=Depends(_current_admin)):
    try:
        result = await app.state.runtime.repository.save_permission_group(request.model_dump(exclude_unset=True))
        app.state.runtime.agents.invalidate_all()
        return result
    except Exception as exc:
        from psycopg import IntegrityError
        if isinstance(exc, IntegrityError):
            raise HTTPException(status_code=409, detail="权限组名称或关联资源无效/重复") from exc
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise


@app.put("/api/admin/permission-groups/{group_id}")
async def update_admin_permission_group(group_id: UUID, request: PermissionGroupWriteRequest, admin=Depends(_current_admin)):
    try:
        result = await app.state.runtime.repository.save_permission_group(request.model_dump(exclude_unset=True), str(group_id))
        app.state.runtime.agents.invalidate_all()
        return result
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        from psycopg import IntegrityError
        if isinstance(exc, IntegrityError):
            raise HTTPException(status_code=409, detail="权限组名称或关联资源无效/重复") from exc
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise


@app.put("/api/admin/users/{user_id}/permission-groups")
async def update_admin_user_permission_groups(
    user_id: UUID,
    request: UserPermissionGroupsRequest,
    admin=Depends(_current_admin),
):
    try:
        group_ids = await app.state.runtime.repository.set_user_permission_groups(
            str(user_id), [str(group_id) for group_id in request.group_ids]
        )
        app.state.runtime.agents.invalidate_all()
        return {"user_id": str(user_id), "group_ids": group_ids}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        from psycopg import IntegrityError
        if isinstance(exc, IntegrityError):
            raise HTTPException(status_code=409, detail="用户或权限组不存在/重复") from exc
        raise


async def _update_organization_permission_groups(kind: str, subject_id: UUID, request: UserPermissionGroupsRequest):
    try:
        group_ids = await app.state.runtime.repository.set_organization_permission_groups(
            kind, str(subject_id), [str(group_id) for group_id in request.group_ids]
        )
        app.state.runtime.agents.invalidate_all()
        return {"subject_id": str(subject_id), "group_ids": group_ids}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.put("/api/admin/roles/{role_id}/permission-groups")
async def update_admin_role_permission_groups(
    role_id: UUID, request: UserPermissionGroupsRequest, admin=Depends(_current_admin),
):
    return await _update_organization_permission_groups("roles", role_id, request)


@app.put("/api/admin/departments/{department_id}/permission-groups")
async def update_admin_department_permission_groups(
    department_id: UUID, request: UserPermissionGroupsRequest, admin=Depends(_current_admin),
):
    return await _update_organization_permission_groups("departments", department_id, request)


@app.delete("/api/admin/permission-groups/{group_id}")
async def delete_admin_permission_group(group_id: UUID, admin=Depends(_current_admin)):
    try:
        await app.state.runtime.repository.delete_permission_group(str(group_id))
        app.state.runtime.agents.invalidate_all()
        return {"ok": True}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _safe_skill_path(name: str) -> Path:
    safe = "".join(char for char in name.strip() if char.isalnum() or char in "-_ ").strip().replace(" ", "-")
    if not safe:
        raise ValueError("Skill 名称无有效路径")
    path = (PROJECT_ROOT / "skills" / safe).resolve()
    if PROJECT_ROOT not in path.parents:
        raise ValueError("Skill 路径越界")
    return path


def _validate_skill_document(content: str) -> None:
    """Require the metadata contract used by Deep Agents' SKILL.md loader."""
    lines = content.splitlines()
    if not lines or lines[0].strip() != "---":
        raise ValueError("SKILL.md 必须以 YAML frontmatter 开始")
    try:
        end = next(index for index, line in enumerate(lines[1:], start=1) if line.strip() == "---")
    except StopIteration as exc:
        raise ValueError("SKILL.md 缺少 frontmatter 结束标记") from exc
    metadata = {line.split(":", 1)[0].strip(): line.split(":", 1)[1].strip() for line in lines[1:end] if ":" in line}
    if not metadata.get("name") or not metadata.get("description"):
        raise ValueError("SKILL.md frontmatter 必须包含 name 和 description")


async def _save_admin_skill(request: SkillConfigRequest, skill_id: str | None = None) -> dict[str, Any]:
    try:
        if request.content is not None:
            _validate_skill_document(request.content)
            root = _safe_skill_path(request.name)
            root.mkdir(parents=True, exist_ok=True)
            (root / "SKILL.md").write_text(request.content, encoding="utf-8")
            relative = str(root.relative_to(PROJECT_ROOT))
            digest = hashlib.sha256(request.content.encode()).hexdigest()
        else:
            relative = str(Path(request.path))
            digest = None
        saved = await app.state.runtime.repository.save_skill(
            {**request.model_dump(), "path": relative, "content_hash": digest, "validation_status": "valid"},
            skill_id,
        )
        app.state.runtime.agents.invalidate_all()
        return saved
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/admin/skills")
async def create_admin_skill(request: SkillConfigRequest, admin=Depends(_current_admin)):
    return await _save_admin_skill(request)


@app.put("/api/admin/skills/{skill_id}")
async def update_admin_skill(skill_id: str, request: SkillConfigRequest, admin=Depends(_current_admin)):
    if not await app.state.runtime.repository.get_skill(skill_id):
        raise HTTPException(status_code=404, detail="Skill 不存在")
    return await _save_admin_skill(request, skill_id)


@app.post("/api/admin/skills/upload")
async def upload_admin_skill(file: UploadFile = File(...), name: str = Form(...), description: str = Form(""), trigger: str = Form(""), admin=Depends(_current_admin)):
    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Skill ZIP 最大 10MB")
    try:
        root = _safe_skill_path(name)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            members = archive.infolist()
            if len(members) > 200 or any(member.file_size > 2 * 1024 * 1024 for member in members):
                raise ValueError("Skill 文件数量或单文件大小超限")
            for member in members:
                target = (root / member.filename).resolve()
                if target != root and root not in target.parents:
                    raise ValueError("ZIP 包含越界路径")
            root.mkdir(parents=True, exist_ok=True)
            for member in members:
                target = (root / member.filename).resolve()
                if member.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(archive.read(member))
    except (zipfile.BadZipFile, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"Skill ZIP 校验失败：{exc}") from exc
    skill_file = root / "SKILL.md"
    if not skill_file.is_file():
        raise HTTPException(status_code=400, detail="ZIP 根目录必须包含 SKILL.md")
    content = skill_file.read_text(encoding="utf-8", errors="replace")
    try:
        _validate_skill_document(content)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Skill ZIP 校验失败：{exc}") from exc
    saved = await app.state.runtime.repository.save_skill({"name": name, "path": str(root.relative_to(PROJECT_ROOT)), "description": description, "trigger": trigger, "version": "1.0.0", "content_hash": hashlib.sha256(content.encode()).hexdigest(), "validation_status": "valid", "enabled": True})
    app.state.runtime.agents.invalidate_all()
    return saved


@app.get("/api/admin/skills/{skill_id}")
async def admin_skill_detail(skill_id: str, admin=Depends(_current_admin)):
    skill = await app.state.runtime.repository.get_skill(skill_id)
    if not skill:
        raise HTTPException(status_code=404, detail="Skill 不存在")
    path = (PROJECT_ROOT / skill["path"] / "SKILL.md").resolve()
    content = path.read_text(encoding="utf-8", errors="replace") if PROJECT_ROOT in path.parents and path.is_file() else ""
    return {**skill, "content": content}


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "app" / "index.html")


@app.post("/api/register")
async def register(credentials: Credentials, response: Response):
    user_id = uuid4()
    async with app.state.runtime.pool.connection() as conn:
        try:
            await conn.execute("INSERT INTO app_users (id, username, password_hash) VALUES (%s, %s, %s)", (user_id, credentials.username, _password_hash(credentials.password)))
            await conn.commit()
        except Exception as exc:
            await conn.rollback()
            raise HTTPException(status_code=409, detail="用户名已存在") from exc
    return await _login_user(response, str(user_id), credentials.username)


async def _login_user(response: Response, user_id: str, username: str):
    token = secrets.token_urlsafe(32)
    async with app.state.runtime.pool.connection() as conn:
        await conn.execute("INSERT INTO app_sessions (token_hash, user_id) VALUES (%s, %s)", (_session_hash(token), user_id))
        await conn.commit()
    response.set_cookie(SESSION_COOKIE, token, httponly=True, samesite="lax", max_age=30 * 86400)
    return {"username": username}


@app.post("/api/login")
async def login(credentials: LoginCredentials, response: Response):
    async with app.state.runtime.pool.connection() as conn:
        result = await conn.execute("SELECT id, username, password_hash FROM app_users WHERE username = %s", (credentials.username,))
        user = await result.fetchone()
    if not user or not _password_matches(credentials.password, user[2]):
        raise HTTPException(status_code=401, detail="用户名或密码错误")
    return await _login_user(response, str(user[0]), user[1])


@app.post("/api/logout")
async def logout(response: Response, session: str | None = Cookie(default=None, alias=SESSION_COOKIE)):
    if session:
        async with app.state.runtime.pool.connection() as conn:
            await conn.execute("DELETE FROM app_sessions WHERE token_hash = %s", (_session_hash(session),))
            await conn.commit()
    response.delete_cookie(SESSION_COOKIE)
    return {"ok": True}


@app.get("/api/me")
async def me(user=Depends(_current_user)):
    return user


async def _conversation(thread_id: str, user_id: str) -> dict[str, Any] | None:
    async with app.state.runtime.pool.connection() as conn:
        result = await conn.execute("SELECT thread_id, title, agent_id, agent_version, runtime_key, created_at, updated_at FROM app_conversations WHERE thread_id=%s AND user_id=%s", (thread_id, user_id))
        row = await result.fetchone()
    if not row:
        return None
    return {"thread_id": row[0], "title": row[1], "agent_id": str(row[2]) if row[2] else None, "agent_version": row[3], "runtime_key": row[4], "created_at": row[5], "updated_at": row[6]}


@app.get("/api/conversations")
async def conversations(user=Depends(_current_user)):
    async with app.state.runtime.pool.connection() as conn:
        # Legacy conversations created before agent binding cannot be resumed
        # safely, so keep them out of the new locked-agent history list.
        result = await conn.execute("SELECT thread_id, title, agent_id, agent_version, runtime_key, created_at, updated_at FROM app_conversations WHERE user_id=%s AND agent_id IS NOT NULL AND agent_version IS NOT NULL ORDER BY updated_at DESC", (user["id"],))
        rows = await result.fetchall()
    visible = []
    for row in rows:
        if await app.state.runtime.repository.can_access_agent(user["id"], str(row[2])):
            visible.append({"thread_id": row[0], "title": row[1], "agent_id": str(row[2]), "agent_version": row[3], "runtime_key": row[4], "created_at": row[5], "updated_at": row[6]})
    return visible


@app.post("/api/conversations")
async def new_conversation(request: NewConversationRequest, user=Depends(_current_user)):
    try:
        handle = await app.state.runtime.agents.get(request.agent_id, user_id=user["id"])
    except (KeyError, RuntimeError, PermissionError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    thread_id = f"{user['id']}-{uuid4()}"
    title = request.title or "新会话"
    async with app.state.runtime.pool.connection() as conn:
        await conn.execute("INSERT INTO app_conversations (thread_id, user_id, title, agent_id, agent_version, runtime_key) VALUES (%s,%s,%s,%s,%s,%s)", (thread_id, user["id"], title, UUID(request.agent_id), handle.version, handle.runtime_key))
        await conn.commit()
    return {"thread_id": thread_id, "title": title, "agent_id": request.agent_id, "agent_version": handle.version, "runtime_key": handle.runtime_key}


@app.get("/api/conversations/{thread_id}/messages")
async def conversation_messages(thread_id: str, user=Depends(_current_user)):
    conversation = await _conversation(thread_id, user["id"])
    if not conversation:
        raise HTTPException(status_code=404, detail="会话不存在")
    if not conversation["agent_id"]:
        return {"conversation": conversation, "messages": []}
    try:
        handle = await app.state.runtime.agents.get(conversation["agent_id"], conversation["agent_version"], user_id=user["id"])
        snapshot = await handle.agent.aget_state({"configurable": {"thread_id": thread_id}})
    except Exception as exc:
        raise HTTPException(status_code=409, detail=f"无法恢复会话运行时：{exc}") from exc
    messages = _conversation_history_messages(snapshot.values.get("messages", []))
    return {"conversation": conversation, "messages": messages}


def _conversation_history_messages(raw_messages: list[Any]) -> list[dict[str, Any]]:
    """Convert checkpoint messages into one browser assistant message per user turn."""
    messages: list[dict[str, Any]] = []
    tool_call_owner: dict[str, dict[str, Any]] = {}
    assistant_turn: dict[str, Any] | None = None
    for message in raw_messages:
        if _is_summary_message(message):
            continue
        message_type = getattr(message, "type", None)
        if message_type == "human":
            assistant_turn = None
            _reasoning, text = _message_parts_from_message(message)
            messages.append({"role": "user", "content": text, "reasoning": "", "created_at": (getattr(message, "additional_kwargs", {}) or {}).get("created_at")})
            continue
        if message_type == "ai":
            reasoning, text = _message_parts_from_message(message)
            if assistant_turn is None:
                assistant_turn = {"role": "agent", "content": "", "reasoning": "", "created_at": (getattr(message, "additional_kwargs", {}) or {}).get("created_at"), "toolCalls": [], "activityOrder": []}
                messages.append(assistant_turn)
            if text:
                assistant_turn["content"] = "\n\n".join(filter(None, [assistant_turn["content"], text]))
            if reasoning:
                assistant_turn["reasoning"] = "\n\n".join(filter(None, [assistant_turn["reasoning"], reasoning]))
            tool_calls = _history_tool_calls_from_message(message)
            if tool_calls:
                for call in tool_calls:
                    tool_call_owner[call["id"]] = call
                    assistant_turn["toolCalls"].append(call)
                    assistant_turn["activityOrder"].append({"kind": "tool", "id": call["id"]})
            continue
        if message_type == "tool":
            tool_id = str(getattr(message, "tool_call_id", "") or getattr(message, "id", "") or "")
            if not tool_id or tool_id not in tool_call_owner:
                continue
            call = tool_call_owner[tool_id]
            call["result"] = _parse_tool_result(getattr(message, "content", ""))
            call["status"] = "complete"
    for message in messages:
        if message["role"] == "agent":
            if not message["toolCalls"]:
                message.pop("toolCalls")
                message.pop("activityOrder")
            elif not message["activityOrder"]:
                message.pop("activityOrder")
    return messages


def _history_tool_calls_from_message(message: Any) -> list[dict[str, Any]]:
    calls = getattr(message, "tool_calls", None) or []
    if not calls:
        raw_calls = (getattr(message, "additional_kwargs", {}) or {}).get("tool_calls") or []
        for raw in raw_calls:
            if not isinstance(raw, dict):
                continue
            function = raw.get("function") if isinstance(raw.get("function"), dict) else {}
            calls.append({
                "id": raw.get("id"),
                "name": function.get("name") or raw.get("name"),
                "args": function.get("arguments") or raw.get("args") or {},
            })
    normalized: list[dict[str, Any]] = []
    for index, call in enumerate(calls):
        if not isinstance(call, dict):
            continue
        tool_id = str(call.get("id") or f"tool-{index + 1}")
        normalized.append({
            "id": tool_id,
            "name": str(call.get("name") or "工具调用"),
            "args": _parse_tool_args(call.get("args", {})),
            "status": "running",
        })
    return normalized


def _is_summary_message(message: Any) -> bool:
    if (getattr(message, "additional_kwargs", {}) or {}).get("lc_source") == "summarization":
        return True
    content = getattr(message, "content", "")
    return isinstance(content, str) and content.startswith("Here is a summary of the conversation to date:")


def _message_parts(content: object) -> tuple[str, str]:
    if isinstance(content, str):
        return "", content
    if isinstance(content, list):
        reasoning: list[str] = []
        text: list[str] = []
        for block in content:
            if not isinstance(block, dict):
                continue
            value = block.get("reasoning", block.get("text", ""))
            if block.get("type") == "reasoning":
                reasoning.append(str(value))
            elif block.get("type") in {"text", "output_text"}:
                text.append(str(value))
        return "".join(reasoning), "".join(text)
    return "", "" if content is None else str(content)


def _message_parts_from_message(message: Any) -> tuple[str, str]:
    reasoning, text = _message_parts(message.content)
    if not reasoning:
        reasoning = str((getattr(message, "additional_kwargs", {}) or {}).get("reasoning_content", ""))
    return reasoning, text


async def _ensure_chat_binding(request: ChatRequest, user: dict[str, Any]) -> tuple[str, dict[str, Any], Any]:
    runtime: Runtime = app.state.runtime
    thread_id = request.thread_id or f"{user['id']}-{uuid4()}"
    conversation = await _conversation(thread_id, user["id"])
    if conversation:
        if request.agent_id and request.agent_id != conversation["agent_id"]:
            raise HTTPException(status_code=409, detail="会话已锁定智能体，不能切换")
        if not conversation["agent_id"] or conversation["agent_version"] is None:
            raise HTTPException(status_code=409, detail="会话缺少智能体绑定，请新建会话")
        try:
            handle = await runtime.agents.get(conversation["agent_id"], conversation["agent_version"], user_id=user["id"])
        except Exception as exc:
            raise HTTPException(status_code=409, detail=f"会话绑定的 Agent 版本不可用：{exc}") from exc
        async with runtime.pool.connection() as conn:
            await conn.execute("UPDATE app_conversations SET updated_at=now(), last_error=NULL WHERE thread_id=%s AND user_id=%s", (thread_id, user["id"]))
            await conn.commit()
        return thread_id, conversation, handle
    if not request.agent_id:
        raise HTTPException(status_code=422, detail="新建聊天必须先选择智能体")
    try:
        handle = await runtime.agents.get(request.agent_id, user_id=user["id"])
    except Exception as exc:
        raise HTTPException(status_code=409, detail=f"智能体无法启动：{exc}") from exc
    async with runtime.pool.connection() as conn:
        await conn.execute("INSERT INTO app_conversations (thread_id,user_id,title,agent_id,agent_version,runtime_key) VALUES (%s,%s,%s,%s,%s,%s)", (thread_id, user["id"], request.message[:40], UUID(request.agent_id), handle.version, handle.runtime_key))
        await conn.commit()
    conversation = await _conversation(thread_id, user["id"])
    assert conversation
    return thread_id, conversation, handle


@app.post("/api/chat")
async def chat(request: ChatRequest, user=Depends(_current_user)):
    thread_id, _conversation_record, handle = await _ensure_chat_binding(request, user)
    return _stream_response(handle.agent, {"messages": [{"role": "user", "content": request.message}]}, thread_id, user["id"], request.thinking)


def _agui_message_text(message: Any) -> str:
    content = getattr(message, "content", "")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            str(part.get("text", ""))
            for part in content
            if isinstance(part, dict) and part.get("type") in {"text", "output_text"}
        )
    return str(content or "")


def _agui_latest_user_message(input_data: RunAgentInput) -> str:
    for message in reversed(input_data.messages):
        if getattr(message, "role", None) == "user":
            return _agui_message_text(message).strip()
    return ""


@app.post("/api/agui")
async def agui_chat(input_data: RunAgentInput, request: Request, user=Depends(_current_user)):
    forwarded = input_data.forwarded_props if isinstance(input_data.forwarded_props, dict) else {}
    agent_id = forwarded.get("agent_id") or request.headers.get("x-deepagent-agent-id")
    thinking = bool(forwarded.get("thinking", False))

    if input_data.resume:
        thread_id = input_data.thread_id
        handle = await _resume_agent(thread_id, user["id"])
    else:
        message = _agui_latest_user_message(input_data)
        if not message:
            raise HTTPException(status_code=422, detail="AG-UI 请求缺少用户消息")
        thread_id, _conversation_record, handle = await _ensure_chat_binding(
            ChatRequest(
                thread_id=input_data.thread_id,
                agent_id=str(agent_id) if agent_id else None,
                message=message,
                thinking=thinking,
            ),
            user,
        )

    # agent_id/thinking are application metadata. Do not pass them into the
    # graph input where they could be mistaken for state fields.
    adapter_input = input_data.model_copy(update={"forwarded_props": {}})
    agui_agent = LangGraphAgent(
        name=handle.agent_id,
        graph=handle.agent,
        config={
            # Deep Agents may legitimately need several model/tool rounds.
            # LangGraph's default is 25, which made longer tool workflows end
            # as an unhandled stream disconnect.
            "recursion_limit": 100,
            "configurable": {
                "thread_id": thread_id,
                "user_id": user["id"],
                "thinking": thinking,
                "workspace_path": str(app.state.runtime.agents.workspace_for_user(user["id"])),
            }
        },
        enable_legacy_on_interrupt_event=False,
        emit_interrupt_outcome=True,
        emit_raw_events=False,
        # Keep subagent lifecycle and attribution visible to the AG-UI client.
        # The frontend renders these as first-class progress cards.
        subagent_visibility="attributed",
    )
    encoder = EventEncoder(accept=request.headers.get("accept"))

    async def event_stream():
        try:
            async for event in agui_agent.run(adapter_input):
                yield encoder.encode(event)
        except GraphRecursionError as exc:
            yield encoder.encode(
                RunErrorEvent(
                    message="智能体执行步骤过多，已达到安全上限（100 步）。请缩小任务范围后重试。",
                    code="GRAPH_RECURSION_LIMIT",
                    raw_event={"detail": str(exc)},
                )
            )
        except Exception as exc:
            yield encoder.encode(
                RunErrorEvent(
                    message=f"智能体运行失败：{exc}",
                    code="AGENT_RUNTIME_ERROR",
                )
            )

    return StreamingResponse(
        event_stream(),
        media_type=encoder.get_content_type(),
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _contains_summary_marker(value: Any) -> bool:
    if isinstance(value, dict):
        if value.get("lc_source") == "summarization":
            return True
        return any(_contains_summary_marker(item) for item in value.values())
    if isinstance(value, (list, tuple)):
        return any(_contains_summary_marker(item) for item in value)
    return (getattr(value, "additional_kwargs", {}) or {}).get("lc_source") == "summarization"


def _json_safe(value: Any) -> Any:
    """Convert LangChain values into data the browser can safely consume."""
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    return str(value)


def _parse_tool_args(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return _json_safe(value)
    if not isinstance(value, str) or not value.strip():
        return {}
    try:
        parsed = json.loads(value)
    except (TypeError, ValueError):
        return {"raw": value}
    return parsed if isinstance(parsed, dict) else {"value": parsed}


def _parse_tool_result(value: Any) -> Any:
    if isinstance(value, (dict, list)):
        return _json_safe(value)
    if isinstance(value, str):
        try:
            return json.loads(value)
        except (TypeError, ValueError):
            return value
    return _json_safe(value)


def _tool_ui_event(name: str, args: dict[str, Any], result: Any) -> dict[str, Any] | None:
    """Map explicit and built-in tool results to the React card registry."""
    parsed = _parse_tool_result(result)
    if isinstance(parsed, dict) and isinstance(parsed.get("ui"), dict):
        ui = parsed["ui"]
        return {"component": str(ui.get("component") or "result"), "props": _json_safe(ui.get("props") or {})}
    tool_name = (name or "").lower()
    if tool_name in {"read_file", "read_file_tool"}:
        return {"component": "file-read", "props": {"path": args.get("file_path") or args.get("path") or "", "content": parsed}}
    if tool_name in {"edit_file", "edit_file_tool", "write_file", "write_file_tool"}:
        return {"component": "file-diff", "props": {"path": args.get("file_path") or args.get("path") or "", "old_string": args.get("old_string") or "", "new_string": args.get("new_string") or args.get("content") or "", "result": parsed}}
    if tool_name in {"ls", "glob", "grep", "project_status", "add_numbers"}:
        return {"component": "result", "props": {"title": name or "工具结果", "data": parsed}}
    return None


def _agent_error_payload(exc: Exception, interrupted: bool, thread_id: str) -> dict[str, Any]:
    message = str(exc)
    normalized = message.lower()
    interrupt_failure = "pending interrupt" in normalized or "not addressed by resume" in normalized or "resume value" in normalized or ("interrupt" in normalized and "resume" in normalized)
    return {"type": "error", "code": "interrupt_resume_failed" if interrupt_failure else "agent_run_failed", "retryable": not interrupted and not interrupt_failure, "thread_id": thread_id, "content": message}


def _stream_response(agent: Any, payload: Any, thread_id: str, user_id: str, thinking: bool) -> StreamingResponse:
    workspace_path = str(app.state.runtime.agents.workspace_for_user(user_id))

    async def event_stream():
        interrupted = False
        summary_notified = False
        seen_tool_calls: set[str] = set()
        tool_states: dict[str, dict[str, Any]] = {}
        progress_index = 0
        try:
            async for chunk in agent.astream(payload, config={"recursion_limit": 100, "configurable": {"thread_id": thread_id, "thinking": thinking}}, context=Context(user_id=user_id, thinking=thinking, workspace_path=workspace_path), stream_mode=["messages", "updates"], version="v2"):
                if chunk.get("type") == "messages":
                    message, metadata = chunk["data"]
                    if _contains_summary_marker(metadata):
                        continue
                    if getattr(message, "type", None) == "AIMessageChunk":
                        for call in getattr(message, "tool_call_chunks", []) or []:
                            tool_id = call.get("id") or call.get("name") or f"tool-{len(tool_states) + 1}"
                            if tool_id and tool_id not in seen_tool_calls:
                                seen_tool_calls.add(tool_id)
                                tool_states[tool_id] = {"name": call.get("name") or "工具调用", "args": ""}
                                yield f"data: {json.dumps({'type':'tool','phase':'start','tool_id':tool_id,'name':call.get('name') or '工具调用'}, ensure_ascii=False)}\n\n"
                            if tool_id:
                                tool_states.setdefault(tool_id, {"name": call.get("name") or "工具调用", "args": ""})["args"] += call.get("args") or ""
                        reasoning, text = _message_parts_from_message(message)
                    elif getattr(message, "type", None) == "tool":
                        tool_id = getattr(message, "tool_call_id", None) or getattr(message, "id", None) or f"result-{len(seen_tool_calls)}"
                        result = _json_safe(message.content)
                        state = tool_states.get(tool_id, {})
                        tool_name = getattr(message, "name", None) or state.get("name") or "工具结果"
                        args = _parse_tool_args(state.get("args", {}))
                        yield f"data: {json.dumps({'type':'tool','phase':'result','tool_id':tool_id,'name':tool_name,'args':args,'content':result}, ensure_ascii=False, default=str)}\n\n"
                        ui = _tool_ui_event(tool_name, args, result)
                        if ui:
                            yield f"data: {json.dumps({'type':'ui', **ui}, ensure_ascii=False, default=str)}\n\n"
                        continue
                    else:
                        continue
                    if reasoning and thinking:
                        yield f"data: {json.dumps({'type':'reasoning','content':reasoning}, ensure_ascii=False)}\n\n"
                    if text:
                        yield f"data: {json.dumps({'type':'token','content':text}, ensure_ascii=False)}\n\n"
                elif chunk.get("type") == "updates":
                    update = chunk.get("data", {})
                    if not summary_notified and _contains_summary_marker(update):
                        summary_notified = True
                        yield f"data: {json.dumps({'type':'ui','component':'summary','props':{'title':'上下文已整理','content':'已自动整理较早的对话内容'}}, ensure_ascii=False)}\n\n"
                    if isinstance(update, dict) and update and not update.get("__interrupt__"):
                        progress_index += 1
                        yield f"data: {json.dumps({'type':'progress','step':progress_index,'label':'正在处理智能体步骤'}, ensure_ascii=False)}\n\n"
                    interrupts = update.get("__interrupt__", []) if isinstance(update, dict) else []
                    for interrupt in interrupts:
                        value = getattr(interrupt, "value", interrupt)
                        interrupted = True
                        event_type = "question" if isinstance(value, dict) and value.get("type") == "question" else "approval"
                        yield f"data: {json.dumps({'type':event_type,'thread_id':thread_id,'value':value}, ensure_ascii=False, default=str)}\n\n"
            if not interrupted:
                yield f"data: {json.dumps({'type':'done','thread_id':thread_id}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps(_agent_error_payload(exc, interrupted, thread_id), ensure_ascii=False)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


async def _resume_agent(thread_id: str, user_id: str):
    conversation = await _conversation(thread_id, user_id)
    if not conversation:
        raise HTTPException(status_code=404, detail="会话不存在")
    if not conversation["agent_id"] or conversation["agent_version"] is None:
        raise HTTPException(status_code=409, detail="会话没有绑定智能体")
    try:
        return await app.state.runtime.agents.get(conversation["agent_id"], conversation["agent_version"], user_id=user_id)
    except Exception as exc:
        raise HTTPException(status_code=409, detail=f"会话运行时不可用：{exc}") from exc


@app.post("/api/chat/question-resume")
async def resume_question(request: QuestionResponse, user=Depends(_current_user)):
    handle = await _resume_agent(request.thread_id, user["id"])
    return _stream_response(handle.agent, Command(resume=request.answer), request.thread_id, user["id"], request.thinking)


@app.post("/api/chat/resume")
async def resume_chat(request: ApprovalRequest, user=Depends(_current_user)):
    handle = await _resume_agent(request.thread_id, user["id"])
    decision_type = request.decision or ("approve" if request.approved else "reject")
    if decision_type not in {"approve", "edit", "reject"}:
        raise HTTPException(status_code=422, detail="不支持的审批决策")
    decision: dict[str, Any] = {"type": decision_type}
    if decision_type == "edit":
        if not request.edited_action or not request.edited_action.get("name"):
            raise HTTPException(status_code=422, detail="编辑决策必须包含工具名和参数")
        decision["edited_action"] = request.edited_action
    return _stream_response(handle.agent, Command(resume={"decisions": [decision]}), request.thread_id, user["id"], request.thinking)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000, reload=False)
