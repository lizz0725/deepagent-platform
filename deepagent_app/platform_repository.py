"""PostgreSQL repository for versioned Agent Platform resources."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from psycopg_pool import AsyncConnectionPool

from .model_secrets import encrypt_secret, is_encrypted, mask_secret_ref
from .platform_config import AgentConfig, AgentWriteRequest, public_agent


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def _decode(value: Any) -> Any:
    if isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    return value


class PlatformRepository:
    """Small explicit repository; SQL stays close to the product contract."""

    def __init__(self, pool: AsyncConnectionPool, project_root: Path):
        self.pool = pool
        self.project_root = project_root.resolve()

    async def setup(self) -> None:
        async with self.pool.connection() as conn:
            await conn.execute(
                """
                ALTER TABLE app_conversations ADD COLUMN IF NOT EXISTS agent_id UUID;
                ALTER TABLE app_conversations ADD COLUMN IF NOT EXISTS agent_version INTEGER;
                ALTER TABLE app_conversations ADD COLUMN IF NOT EXISTS runtime_key TEXT;
                ALTER TABLE app_conversations ADD COLUMN IF NOT EXISTS last_error TEXT;

                CREATE TABLE IF NOT EXISTS platform_models (
                    id UUID PRIMARY KEY,
                    provider TEXT NOT NULL,
                    model_name TEXT NOT NULL,
                    display_name TEXT NOT NULL,
                    base_url TEXT,
                    api_key_ref TEXT,
                    config JSONB NOT NULL DEFAULT '{}'::jsonb,
                    enabled BOOLEAN NOT NULL DEFAULT true,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    UNIQUE(provider, model_name)
                );
                CREATE TABLE IF NOT EXISTS platform_mcp_servers (
                    id UUID PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    transport TEXT NOT NULL,
                    endpoint TEXT,
                    command TEXT,
                    args JSONB NOT NULL DEFAULT '[]'::jsonb,
                    timeout_ms INTEGER NOT NULL DEFAULT 30000,
                    headers JSONB NOT NULL DEFAULT '{}'::jsonb,
                    tools JSONB NOT NULL DEFAULT '{}'::jsonb,
                    enabled BOOLEAN NOT NULL DEFAULT true,
                    health_status TEXT NOT NULL DEFAULT 'unknown',
                    last_error TEXT,
                    last_checked_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
                );
                CREATE TABLE IF NOT EXISTS platform_skills (
                    id UUID PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    path TEXT UNIQUE NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    trigger_text TEXT NOT NULL DEFAULT '',
                    version TEXT NOT NULL DEFAULT '1.0.0',
                    content_hash TEXT,
                    validation_status TEXT NOT NULL DEFAULT 'unknown',
                    enabled BOOLEAN NOT NULL DEFAULT true,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
                );
                CREATE TABLE IF NOT EXISTS platform_agents (
                    id UUID PRIMARY KEY,
                    name TEXT NOT NULL,
                    icon TEXT NOT NULL DEFAULT '✦',
                    description TEXT NOT NULL DEFAULT '',
                    model_id UUID NOT NULL REFERENCES platform_models(id),
                    config JSONB NOT NULL,
                    access_mode TEXT NOT NULL DEFAULT 'public',
                    status TEXT NOT NULL DEFAULT 'draft',
                    version INTEGER NOT NULL DEFAULT 1,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    published_at TIMESTAMPTZ
                );
                CREATE TABLE IF NOT EXISTS platform_agent_versions (
                    agent_id UUID NOT NULL REFERENCES platform_agents(id) ON DELETE CASCADE,
                    version INTEGER NOT NULL,
                    name TEXT NOT NULL,
                    icon TEXT NOT NULL DEFAULT '✦',
                    description TEXT NOT NULL DEFAULT '',
                    model_id UUID NOT NULL REFERENCES platform_models(id),
                    config JSONB NOT NULL,
                    status TEXT NOT NULL DEFAULT 'draft',
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    published_at TIMESTAMPTZ,
                    PRIMARY KEY (agent_id, version)
                );
                CREATE TABLE IF NOT EXISTS permission_groups (
                    id UUID PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    group_type TEXT NOT NULL DEFAULT 'capability',
                    enabled BOOLEAN NOT NULL DEFAULT true,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
                );
                ALTER TABLE platform_agents ADD COLUMN IF NOT EXISTS access_mode TEXT NOT NULL DEFAULT 'public';
                ALTER TABLE permission_groups ADD COLUMN IF NOT EXISTS group_type TEXT NOT NULL DEFAULT 'capability';
                CREATE TABLE IF NOT EXISTS agent_access_groups (
                    agent_id UUID NOT NULL REFERENCES platform_agents(id) ON DELETE CASCADE,
                    group_id UUID NOT NULL REFERENCES permission_groups(id) ON DELETE CASCADE,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    PRIMARY KEY (agent_id, group_id)
                );
                CREATE TABLE IF NOT EXISTS platform_departments (
                    id UUID PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    enabled BOOLEAN NOT NULL DEFAULT true,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
                );
                CREATE TABLE IF NOT EXISTS platform_roles (
                    id UUID PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    enabled BOOLEAN NOT NULL DEFAULT true,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
                );
                ALTER TABLE app_users ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES platform_departments(id) ON DELETE SET NULL;
                CREATE TABLE IF NOT EXISTS app_user_roles (
                    user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
                    role_id UUID NOT NULL REFERENCES platform_roles(id) ON DELETE CASCADE,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    PRIMARY KEY (user_id, role_id)
                );
                CREATE TABLE IF NOT EXISTS user_permission_groups (
                    user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
                    group_id UUID NOT NULL REFERENCES permission_groups(id) ON DELETE CASCADE,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    PRIMARY KEY (user_id, group_id)
                );
                CREATE TABLE IF NOT EXISTS group_skills (
                    group_id UUID NOT NULL REFERENCES permission_groups(id) ON DELETE CASCADE,
                    skill_id UUID NOT NULL REFERENCES platform_skills(id) ON DELETE CASCADE,
                    PRIMARY KEY (group_id, skill_id)
                );
                CREATE TABLE IF NOT EXISTS group_mcp_tools (
                    group_id UUID NOT NULL REFERENCES permission_groups(id) ON DELETE CASCADE,
                    mcp_id UUID NOT NULL REFERENCES platform_mcp_servers(id) ON DELETE CASCADE,
                    tool_key TEXT NOT NULL,
                    PRIMARY KEY (group_id, mcp_id, tool_key)
                );
                CREATE TABLE IF NOT EXISTS role_permission_groups (
                    role_id UUID NOT NULL REFERENCES platform_roles(id) ON DELETE CASCADE,
                    group_id UUID NOT NULL REFERENCES permission_groups(id) ON DELETE CASCADE,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    PRIMARY KEY (role_id, group_id)
                );
                CREATE TABLE IF NOT EXISTS department_permission_groups (
                    department_id UUID NOT NULL REFERENCES platform_departments(id) ON DELETE CASCADE,
                    group_id UUID NOT NULL REFERENCES permission_groups(id) ON DELETE CASCADE,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    PRIMARY KEY (department_id, group_id)
                );
                CREATE INDEX IF NOT EXISTS user_permission_groups_group_idx
                    ON user_permission_groups(group_id, user_id);
                CREATE INDEX IF NOT EXISTS app_user_roles_role_idx ON app_user_roles(role_id, user_id);
                CREATE INDEX IF NOT EXISTS role_permission_groups_group_idx ON role_permission_groups(group_id, role_id);
                CREATE INDEX IF NOT EXISTS department_permission_groups_group_idx ON department_permission_groups(group_id, department_id);
                CREATE INDEX IF NOT EXISTS platform_agents_status_idx
                    ON platform_agents(status, updated_at DESC);
                """
            )
            # Built-in tools are configured per Agent version (`tool_policies`),
            # not granted through user permission groups. Remove the obsolete
            # prototype table from existing installations as part of setup.
            await conn.execute("DROP TABLE IF EXISTS group_builtin_tools")
            await self._seed(conn)
            # Early prototype databases used a non-standard placeholder model
            # name. Migrate only that seeded record and its agent references;
            # never rewrite a user-created provider model.
            await conn.execute(
                """
                UPDATE platform_agent_versions AS version
                SET model_id = chat.id,
                    config = jsonb_set(version.config, '{model_id}', to_jsonb(chat.id::text))
                FROM platform_models AS chat, platform_models AS legacy
                WHERE chat.provider = 'deepseek' AND chat.model_name = 'deepseek-chat'
                  AND legacy.provider = 'deepseek' AND legacy.model_name = 'deepseek-flash'
                  AND legacy.display_name = 'DeepSeek Flash'
                  AND version.model_id = legacy.id
                """
            )
            await conn.execute(
                """
                UPDATE platform_agents AS agent
                SET model_id = chat.id,
                    config = jsonb_set(agent.config, '{model_id}', to_jsonb(chat.id::text))
                FROM platform_models AS chat, platform_models AS legacy
                WHERE chat.provider = 'deepseek' AND chat.model_name = 'deepseek-chat'
                  AND legacy.provider = 'deepseek' AND legacy.model_name = 'deepseek-flash'
                  AND legacy.display_name = 'DeepSeek Flash'
                  AND agent.model_id = legacy.id
                """
            )
            await conn.execute(
                """
                DELETE FROM platform_models AS legacy
                WHERE legacy.provider = 'deepseek'
                  AND legacy.model_name = 'deepseek-flash'
                  AND legacy.display_name = 'DeepSeek Flash'
                  AND NOT EXISTS (
                      SELECT 1 FROM platform_agents WHERE model_id = legacy.id
                  )
                  AND NOT EXISTS (
                      SELECT 1 FROM platform_agent_versions WHERE model_id = legacy.id
                  )
                """
            )
            # Backfill the immutable snapshot table for agents created before
            # version history was introduced. This is idempotent and keeps old
            # conversation bindings reconstructable after a process restart.
            await conn.execute(
                """
                INSERT INTO platform_agent_versions
                    (agent_id, version, name, icon, description, model_id, config, status, created_at, updated_at, published_at)
                SELECT id, version, name, icon, description, model_id, config, status, created_at, updated_at, published_at
                FROM platform_agents
                ON CONFLICT (agent_id, version) DO NOTHING
                """
            )
            await self._migrate_model_secrets(conn)
            await conn.commit()

    async def _migrate_model_secrets(self, conn) -> None:
        """Encrypt keys saved by the prototype UI as plaintext references."""
        result = await conn.execute(
            "SELECT id, api_key_ref FROM platform_models "
            "WHERE api_key_ref IS NOT NULL AND api_key_ref <> '' "
            "AND api_key_ref NOT LIKE 'env:%' AND api_key_ref NOT LIKE 'enc:v1:%'"
        )
        for model_id, api_key_ref in await result.fetchall():
            await conn.execute(
                "UPDATE platform_models SET api_key_ref=%s, updated_at=now() WHERE id=%s",
                (encrypt_secret(api_key_ref, self.project_root), model_id),
            )

    async def _seed(self, conn) -> None:
        await conn.execute(
            """
            INSERT INTO platform_models (id, provider, model_name, display_name, api_key_ref, config)
            VALUES (%s, 'deepseek', %s, 'DeepSeek Flash', 'env:DEEPSEEK_API_KEY', %s)
            ON CONFLICT (provider, model_name) DO NOTHING
            """,
            (uuid4(), "deepseek-chat", _json({"temperature": 0, "timeout": 120})),
        )
        await conn.execute(
            """
            UPDATE platform_models
            SET display_name = 'DeepSeek Chat'
            WHERE provider = 'deepseek' AND model_name = 'deepseek-chat'
              AND display_name = 'DeepSeek Flash'
            """
        )
        await conn.execute(
            """
            UPDATE platform_models
            SET model_name = 'deepseek-chat', display_name = 'DeepSeek Chat'
            WHERE provider = 'deepseek' AND model_name = 'deepseek-flash'
              AND NOT EXISTS (
                  SELECT 1 FROM platform_models
                  WHERE provider = 'deepseek' AND model_name = 'deepseek-chat'
              )
            """
        )
        for name, endpoint in (
            ("docs-langchain", "https://docs.langchain.com/mcp"),
            ("reference-langchain", "https://reference.langchain.com/mcp"),
        ):
            await conn.execute(
                """
                INSERT INTO platform_mcp_servers (id, name, transport, endpoint)
                VALUES (%s, %s, 'http', %s)
                ON CONFLICT (name) DO NOTHING
                """,
                (uuid4(), name, endpoint),
            )
        skills_root = self.project_root / "skills"
        if skills_root.is_dir():
            for skill_file in sorted(skills_root.glob("*/SKILL.md")):
                content = skill_file.read_text(encoding="utf-8", errors="replace")
                digest = hashlib.sha256(content.encode()).hexdigest()
                description = ""
                for line in content.splitlines():
                    if line.lower().startswith("description:"):
                        description = line.split(":", 1)[1].strip().strip('"')
                        break
                await conn.execute(
                    """
                    INSERT INTO platform_skills
                        (id, name, path, description, content_hash, validation_status)
                    VALUES (%s, %s, %s, %s, %s, 'valid')
                    ON CONFLICT (name) DO UPDATE SET
                        path = EXCLUDED.path,
                        description = EXCLUDED.description,
                        content_hash = EXCLUDED.content_hash,
                        validation_status = 'valid',
                        updated_at = now()
                    """,
                    (
                        uuid4(),
                        skill_file.parent.name,
                        str(skill_file.parent.relative_to(self.project_root)),
                        description,
                        digest,
                    ),
                )
        model = await conn.execute(
            "SELECT id FROM platform_models WHERE provider = 'deepseek' ORDER BY created_at LIMIT 1"
        )
        model_row = await model.fetchone()
        mcp_rows = await conn.execute(
            "SELECT id FROM platform_mcp_servers WHERE name IN ('docs-langchain', 'reference-langchain')"
        )
        mcp_ids = [str(row[0]) for row in await mcp_rows.fetchall()]
        skill_rows = await conn.execute(
            """
            SELECT id, name FROM platform_skills
            WHERE name IN ('code-review', 'visualization')
            """
        )
        skill_by_name = {row[1]: str(row[0]) for row in await skill_rows.fetchall()}
        default_skill_ids = [
            skill_by_name[name]
            for name in ("code-review", "visualization")
            if name in skill_by_name
        ]
        if model_row:
            agent_id = uuid4()
            config = AgentConfig(
                id=str(agent_id),
                name="开发协作助手",
                icon="✦",
                description="熟悉 LangChain、LangGraph 与 Deep Agents 的工程协作助手。",
                model_id=str(model_row[0]),
                system_prompt=(
                    "你是一个严谨的工程协作 Deep Agent。回答 LangChain、LangGraph、Deep Agents "
                    "问题时优先使用官方 MCP 文档工具；涉及代码修改时先理解项目结构，再给出可验证的实现。"
                ),
                mcp_ids=mcp_ids,
                skill_ids=default_skill_ids,
                tool_policies={
                    "move_file": {"mode": "approval"},
                    "delete": {"mode": "approval"},
                    "write_file": {"mode": "approval"},
                    "edit_file": {"mode": "approval"},
                },
            )
            await conn.execute(
                """
                INSERT INTO platform_agents
                    (id, name, icon, description, model_id, config, status, version, published_at)
                SELECT %s, %s, %s, %s, %s, %s, 'published', 1, now()
                WHERE NOT EXISTS (SELECT 1 FROM platform_agents)
                """,
                (
                    agent_id,
                    config.name,
                    config.icon,
                    config.description,
                    UUID(config.model_id),
                    _json(config.model_dump(mode="json")),
                ),
            )
        await self._ensure_default_agent_skills(conn, default_skill_ids)

    async def _ensure_default_agent_skills(self, conn, default_skill_ids: list[str]) -> None:
        """Append newly added built-in skills to the seeded assistant."""
        if not default_skill_ids:
            return
        result = await conn.execute(
            """
            SELECT id, version, name, icon, description, model_id, config, status
            FROM platform_agents
            WHERE name = '开发协作助手'
            """
        )
        for row in await result.fetchall():
            config = _decode(row[6]) or {}
            if not isinstance(config, dict):
                continue
            current_ids = [str(item) for item in config.get("skill_ids", []) if item]
            merged_ids = current_ids[:]
            for skill_id in default_skill_ids:
                if skill_id not in merged_ids:
                    merged_ids.append(skill_id)
            if merged_ids == current_ids:
                continue
            config["skill_ids"] = merged_ids
            next_version = int(row[1]) + 1
            await conn.execute(
                """
                UPDATE platform_agents
                SET config=%s, version=%s, updated_at=now()
                WHERE id=%s
                """,
                (_json(config), next_version, row[0]),
            )
            await conn.execute(
                """
                INSERT INTO platform_agent_versions
                    (agent_id, version, name, icon, description, model_id, config, status, published_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s, CASE WHEN %s = 'published' THEN now() ELSE NULL END)
                ON CONFLICT (agent_id, version) DO NOTHING
                """,
                (row[0], next_version, row[2], row[3], row[4], row[5], _json(config), row[7], row[7]),
            )

    @staticmethod
    def _model_row(row, *, include_secret: bool = False) -> dict[str, Any]:
        return {
            "id": str(row[0]),
            "provider": row[1],
            "model_name": row[2],
            "display_name": row[3],
            "base_url": row[4],
            "api_key_ref": row[5] if include_secret else mask_secret_ref(row[5]),
            "has_api_key": bool(row[5]),
            "config": _decode(row[6]) or {},
            "enabled": row[7],
            "updated_at": row[8],
        }

    @staticmethod
    def _mcp_row(row) -> dict[str, Any]:
        return {
            "id": str(row[0]),
            "name": row[1],
            "transport": row[2],
            "endpoint": row[3],
            "command": row[4],
            "args": _decode(row[5]) or [],
            "timeout_ms": row[6],
            "headers": _decode(row[7]) or {},
            "tools": _decode(row[8]) or {},
            "enabled": row[9],
            "health_status": row[10],
            "last_error": row[11],
            "last_checked_at": row[12],
        }

    @staticmethod
    def _skill_row(row) -> dict[str, Any]:
        return {
            "id": str(row[0]),
            "name": row[1],
            "path": row[2],
            "description": row[3],
            "trigger": row[4],
            "version": row[5],
            "content_hash": row[6],
            "validation_status": row[7],
            "enabled": row[8],
            "updated_at": row[9],
        }

    @staticmethod
    def _agent_row(row) -> dict[str, Any]:
        return {
            "id": str(row[0]),
            "name": row[1],
            "icon": row[2],
            "description": row[3],
            "model_id": str(row[4]),
            "config": _decode(row[5]) or {},
            "status": row[6],
            "version": row[7],
            "created_at": row[8],
            "updated_at": row[9],
            "published_at": row[10],
            "access_mode": row[11] if len(row) > 11 else "public",
        }

    async def list_agents(self, *, public: bool = False) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            rows = await conn.execute(
                """
                SELECT id, name, icon, description, model_id, config, status, version,
                       created_at, updated_at, published_at, access_mode
                FROM platform_agents
                WHERE (%s = false OR status = 'published')
                ORDER BY updated_at DESC
                """,
                (public,),
            )
            items = [self._agent_row(row) for row in await rows.fetchall()]
            await self._attach_agent_access_groups(conn, items)
        return [public_agent(item) for item in items] if public else items

    async def _attach_agent_access_groups(self, conn, agents: list[dict[str, Any]]) -> None:
        if not agents:
            return
        result = await conn.execute(
            "SELECT agent_id, group_id FROM agent_access_groups WHERE agent_id=ANY(%s) ORDER BY agent_id, group_id",
            ([UUID(agent["id"]) for agent in agents],),
        )
        groups: dict[str, list[str]] = {agent["id"]: [] for agent in agents}
        for agent_id, group_id in await result.fetchall():
            groups[str(agent_id)].append(str(group_id))
        for agent in agents:
            agent["access_group_ids"] = groups[agent["id"]]

    async def list_user_agents(self, user_id: str) -> list[dict[str, Any]]:
        """List published agents visible to this user through public or group access."""
        async with self.pool.connection() as conn:
            rows = await conn.execute(
                """
                SELECT a.id, a.name, a.icon, a.description, a.model_id, a.config,
                       a.status, a.version, a.created_at, a.updated_at, a.published_at, a.access_mode
                FROM platform_agents a
                WHERE a.status='published' AND (
                    a.access_mode='public' OR EXISTS (
                        SELECT 1 FROM agent_access_groups aag
                        JOIN permission_groups g ON g.id=aag.group_id
                        WHERE aag.agent_id=a.id AND g.enabled=true AND g.group_type='agent_access'
                          AND g.id IN (
                            SELECT group_id FROM user_permission_groups WHERE user_id=%s UNION
                            SELECT dpg.group_id FROM department_permission_groups dpg
                              JOIN app_users u ON u.department_id=dpg.department_id
                              JOIN platform_departments d ON d.id=dpg.department_id AND d.enabled=true
                              WHERE u.id=%s UNION
                            SELECT rpg.group_id FROM role_permission_groups rpg
                              JOIN app_user_roles ur ON ur.role_id=rpg.role_id
                              JOIN platform_roles r ON r.id=rpg.role_id AND r.enabled=true
                              WHERE ur.user_id=%s
                          )
                    )
                ) ORDER BY a.updated_at DESC
                """,
                (user_id, user_id, user_id),
            )
            return [public_agent(self._agent_row(row)) for row in await rows.fetchall()]

    async def can_access_agent(self, user_id: str, agent_id: str) -> bool:
        """Check current access policy; group membership is a union across sources."""
        async with self.pool.connection() as conn:
            result = await conn.execute(
                """
                SELECT a.access_mode='public' OR EXISTS (
                    SELECT 1 FROM agent_access_groups aag
                    JOIN permission_groups g ON g.id=aag.group_id
                    WHERE aag.agent_id=a.id AND g.enabled=true AND g.group_type='agent_access'
                      AND g.id IN (
                        SELECT group_id FROM user_permission_groups WHERE user_id=%s UNION
                        SELECT dpg.group_id FROM department_permission_groups dpg
                          JOIN app_users u ON u.department_id=dpg.department_id
                          JOIN platform_departments d ON d.id=dpg.department_id AND d.enabled=true
                          WHERE u.id=%s UNION
                        SELECT rpg.group_id FROM role_permission_groups rpg
                          JOIN app_user_roles ur ON ur.role_id=rpg.role_id
                          JOIN platform_roles r ON r.id=rpg.role_id AND r.enabled=true
                          WHERE ur.user_id=%s
                      )
                ) FROM platform_agents a WHERE a.id=%s
                """,
                (user_id, user_id, user_id, agent_id),
            )
            row = await result.fetchone()
        return bool(row and row[0])

    async def get_agent(self, agent_id: str, version: int | None = None, *, published_only: bool = False) -> dict[str, Any] | None:
        if version is not None:
            query = """
                SELECT v.agent_id, v.name, v.icon, v.description, v.model_id, v.config, v.status,
                       v.version, v.created_at, v.updated_at, v.published_at, a.access_mode
                FROM platform_agent_versions v JOIN platform_agents a ON a.id=v.agent_id
                WHERE v.agent_id = %s AND v.version = %s
            """
            params: list[Any] = [agent_id, version]
        else:
            query = """
                SELECT id, name, icon, description, model_id, config, status, version,
                       created_at, updated_at, published_at, access_mode
                FROM platform_agents WHERE id = %s
            """
            params = [agent_id]
            if published_only:
                query += " AND status = 'published'"
        async with self.pool.connection() as conn:
            row = await conn.execute(query, params)
            value = await row.fetchone()
            if not value:
                return None
            agent = self._agent_row(value)
            await self._attach_agent_access_groups(conn, [agent])
        return agent

    async def save_agent(self, request: AgentWriteRequest, agent_id: str | None = None) -> dict[str, Any]:
        config = request.to_config(agent_id)
        new_id = UUID(agent_id) if agent_id else uuid4()
        async with self.pool.connection() as conn:
            if agent_id:
                current_result = await conn.execute(
                    "SELECT version FROM platform_agents WHERE id = %s FOR UPDATE",
                    (new_id,),
                )
                current = await current_result.fetchone()
                if not current:
                    raise KeyError("智能体不存在")
                if request.expected_version is not None and current[0] != request.expected_version:
                    raise ValueError(f"配置版本冲突，当前版本为 {current[0]}")
                if request.access_mode == "public":
                    linked_groups = await conn.execute(
                        "SELECT 1 FROM agent_access_groups WHERE agent_id=%s LIMIT 1",
                        (new_id,),
                    )
                    if await linked_groups.fetchone():
                        raise ValueError("请先在智能体访问权限组中移除此智能体，再设为所有用户可访问")
                next_version = current[0] + 1
                await conn.execute(
                    """
                    UPDATE platform_agents SET name=%s, icon=%s, description=%s, model_id=%s,
                        access_mode=%s,
                        config=%s, status='draft', version=version+1, updated_at=now(), published_at=NULL
                    WHERE id=%s
                    """,
                    (config.name, config.icon, config.description, UUID(config.model_id), request.access_mode, _json(config.model_dump(mode="json")), new_id),
                )
                await conn.execute(
                    """
                    INSERT INTO platform_agent_versions
                        (agent_id, version, name, icon, description, model_id, config, status)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,'draft')
                    """,
                    (new_id, next_version, config.name, config.icon, config.description, UUID(config.model_id), _json(config.model_dump(mode="json"))),
                )
            else:
                next_version = 1
                await conn.execute(
                    """
                    INSERT INTO platform_agents
                        (id, name, icon, description, model_id, config, status, version, access_mode)
                    VALUES (%s,%s,%s,%s,%s,%s,'draft',1,%s)
                    """,
                    (new_id, config.name, config.icon, config.description, UUID(config.model_id), _json(config.model_dump(mode="json")), request.access_mode),
                )
                await conn.execute(
                    """
                    INSERT INTO platform_agent_versions
                        (agent_id, version, name, icon, description, model_id, config, status)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,'draft')
                    """,
                    (new_id, next_version, config.name, config.icon, config.description, UUID(config.model_id), _json(config.model_dump(mode="json"))),
                )
            await conn.commit()
        result = await self.get_agent(str(new_id))
        assert result
        return result

    async def publish_agent(self, agent_id: str, expected_version: int | None = None) -> dict[str, Any]:
        async with self.pool.connection() as conn:
            current = await conn.execute("SELECT version, name, icon, description, model_id, config FROM platform_agents WHERE id=%s FOR UPDATE", (agent_id,))
            row = await current.fetchone()
            if not row:
                raise KeyError("智能体不存在")
            if expected_version is not None and row[0] != expected_version:
                raise ValueError(f"配置版本冲突，当前版本为 {row[0]}")
            next_version = row[0] + 1
            await conn.execute(
                "UPDATE platform_agents SET status='published', version=version+1, updated_at=now(), published_at=now() WHERE id=%s",
                (agent_id,),
            )
            await conn.execute(
                """
                INSERT INTO platform_agent_versions
                    (agent_id, version, name, icon, description, model_id, config, status, published_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,'published',now())
                """,
                (agent_id, next_version, row[1], row[2], row[3], row[4], _json(row[5])),
            )
            await conn.commit()
        result = await self.get_agent(agent_id)
        assert result
        return result

    async def list_agent_versions(self, agent_id: str) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            current_result = await conn.execute(
                "SELECT version FROM platform_agents WHERE id=%s",
                (agent_id,),
            )
            current = await current_result.fetchone()
            if not current:
                raise KeyError("智能体不存在")
            rows = await conn.execute(
                """
                SELECT versions.version, versions.name, versions.status,
                       versions.created_at, versions.published_at,
                       COUNT(conversations.thread_id)::INTEGER AS conversation_count
                FROM platform_agent_versions AS versions
                LEFT JOIN app_conversations AS conversations
                  ON conversations.agent_id=versions.agent_id
                 AND conversations.agent_version=versions.version
                WHERE versions.agent_id=%s
                GROUP BY versions.agent_id, versions.version
                ORDER BY versions.version DESC
                """,
                (agent_id,),
            )
            return [
                {
                    "version": row[0],
                    "name": row[1],
                    "status": row[2],
                    "created_at": row[3],
                    "published_at": row[4],
                    "conversation_count": row[5],
                    "current": row[0] == current[0],
                }
                for row in await rows.fetchall()
            ]

    async def clean_agent_version(self, agent_id: str, version: int) -> dict[str, Any]:
        """Move chats pinned to a historical config to the current config, then remove it."""
        async with self.pool.connection() as conn:
            current_result = await conn.execute(
                "SELECT version FROM platform_agents WHERE id=%s FOR UPDATE",
                (agent_id,),
            )
            current = await current_result.fetchone()
            if not current:
                raise KeyError("智能体不存在")
            current_version = current[0]
            if version == current_version:
                raise ValueError("不能清理智能体当前版本")

            target_result = await conn.execute(
                "SELECT version FROM platform_agent_versions WHERE agent_id=%s AND version=%s FOR UPDATE",
                (agent_id, version),
            )
            if not await target_result.fetchone():
                raise KeyError("智能体版本不存在")

            count_result = await conn.execute(
                "SELECT COUNT(*) FROM app_conversations WHERE agent_id=%s AND agent_version=%s",
                (agent_id, version),
            )
            count_row = await count_result.fetchone()
            migrated_count = int(count_row[0] if count_row else 0)
            if migrated_count:
                await conn.execute(
                    """
                    UPDATE app_conversations
                    SET agent_version=%s, runtime_key=%s
                    WHERE agent_id=%s AND agent_version=%s
                    """,
                    (current_version, f"{agent_id}:v{current_version}", agent_id, version),
                )
            await conn.execute(
                "DELETE FROM platform_agent_versions WHERE agent_id=%s AND version=%s",
                (agent_id, version),
            )
            await conn.commit()
        return {
            "agent_id": agent_id,
            "deleted_version": version,
            "target_version": current_version,
            "migrated_conversations": migrated_count,
        }

    async def set_agent_status(self, agent_id: str, status: str) -> dict[str, Any]:
        if status not in {"published", "disabled", "archived", "draft"}:
            raise ValueError("不支持的智能体状态")
        async with self.pool.connection() as conn:
            await conn.execute("UPDATE platform_agents SET status=%s, updated_at=now() WHERE id=%s", (status, agent_id))
            await conn.commit()
        result = await self.get_agent(agent_id)
        if not result:
            raise KeyError("智能体不存在")
        return result

    async def list_models(self) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            result = await conn.execute("SELECT id, provider, model_name, display_name, base_url, api_key_ref, config, enabled, updated_at FROM platform_models ORDER BY updated_at DESC")
            return [self._model_row(row, include_secret=False) for row in await result.fetchall()]

    async def get_model(self, model_id: str) -> dict[str, Any] | None:
        async with self.pool.connection() as conn:
            result = await conn.execute("SELECT id, provider, model_name, display_name, base_url, api_key_ref, config, enabled, updated_at FROM platform_models WHERE id=%s", (model_id,))
            row = await result.fetchone()
        return self._model_row(row, include_secret=True) if row else None

    async def delete_model(self, model_id: str) -> None:
        """Delete an unused model without breaking live or historical agent configs."""
        target = UUID(model_id)
        async with self.pool.connection() as conn:
            model = await conn.execute(
                "SELECT id FROM platform_models WHERE id=%s FOR UPDATE",
                (target,),
            )
            if not await model.fetchone():
                raise KeyError("模型不存在")

            current = await conn.execute(
                "SELECT name FROM platform_agents WHERE model_id=%s ORDER BY name",
                (target,),
            )
            current_agents = [row[0] for row in await current.fetchall()]
            versions = await conn.execute(
                "SELECT name, version FROM platform_agent_versions WHERE model_id=%s ORDER BY name, version",
                (target,),
            )
            version_refs = await versions.fetchall()
            if current_agents or version_refs:
                refs = []
                if current_agents:
                    refs.append(f"当前智能体：{', '.join(current_agents)}")
                if version_refs:
                    refs.append(
                        "历史版本："
                        + ", ".join(f"{name} v{version}" for name, version in version_refs)
                    )
                raise ValueError("该模型仍被引用，不能删除（" + "；".join(refs) + "）。请先解除智能体配置引用。")

            await conn.execute("DELETE FROM platform_models WHERE id=%s", (target,))
            await conn.commit()

    async def save_model(self, payload: dict[str, Any], model_id: str | None = None) -> dict[str, Any]:
        target = UUID(model_id) if model_id else uuid4()
        async with self.pool.connection() as conn:
            existing_ref = None
            if model_id:
                existing = await conn.execute(
                    "SELECT api_key_ref FROM platform_models WHERE id=%s",
                    (target,),
                )
                existing_row = await existing.fetchone()
                existing_ref = existing_row[0] if existing_row else None

            entered_key = str(payload.get("api_key") or "").strip()
            legacy_ref = str(payload.get("api_key_ref") or "").strip()
            if entered_key:
                stored_ref = encrypt_secret(entered_key, self.project_root)
            elif legacy_ref:
                stored_ref = legacy_ref if legacy_ref.startswith("env:") else encrypt_secret(legacy_ref, self.project_root)
            elif existing_ref:
                stored_ref = existing_ref
            else:
                stored_ref = None
            await conn.execute(
                """
                INSERT INTO platform_models (id, provider, model_name, display_name, base_url, api_key_ref, config, enabled)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (id) DO UPDATE SET provider=EXCLUDED.provider, model_name=EXCLUDED.model_name,
                    display_name=EXCLUDED.display_name, base_url=EXCLUDED.base_url, api_key_ref=EXCLUDED.api_key_ref,
                    config=EXCLUDED.config, enabled=EXCLUDED.enabled, updated_at=now()
                """,
                (target, payload["provider"], payload["model_name"], payload["display_name"], payload.get("base_url"), stored_ref, _json(payload.get("config", {})), payload.get("enabled", True)),
            )
            await conn.commit()
        result = await self.get_model(str(target))
        assert result
        return {**result, "api_key_ref": mask_secret_ref(result.get("api_key_ref"))}

    async def list_mcps(self) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            result = await conn.execute("SELECT id, name, transport, endpoint, command, args, timeout_ms, headers, tools, enabled, health_status, last_error, last_checked_at FROM platform_mcp_servers ORDER BY updated_at DESC")
            return [self._mcp_row(row) for row in await result.fetchall()]

    async def get_mcp(self, mcp_id: str) -> dict[str, Any] | None:
        async with self.pool.connection() as conn:
            result = await conn.execute("SELECT id, name, transport, endpoint, command, args, timeout_ms, headers, tools, enabled, health_status, last_error, last_checked_at FROM platform_mcp_servers WHERE id=%s", (mcp_id,))
            row = await result.fetchone()
        return self._mcp_row(row) if row else None

    async def save_mcp(self, payload: dict[str, Any], mcp_id: str | None = None) -> dict[str, Any]:
        target = UUID(mcp_id) if mcp_id else uuid4()
        async with self.pool.connection() as conn:
            await conn.execute(
                """
                INSERT INTO platform_mcp_servers (id, name, transport, endpoint, command, args, timeout_ms, headers, enabled)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, transport=EXCLUDED.transport,
                    endpoint=EXCLUDED.endpoint, command=EXCLUDED.command, args=EXCLUDED.args,
                    timeout_ms=EXCLUDED.timeout_ms, headers=EXCLUDED.headers, enabled=EXCLUDED.enabled, updated_at=now()
                """,
                (target, payload["name"], payload.get("transport", "http"), payload.get("endpoint"), payload.get("command"), _json(payload.get("args", [])), payload.get("timeout_ms", 30_000), _json(payload.get("headers", {})), payload.get("enabled", True)),
            )
            await conn.commit()
        result = await self.get_mcp(str(target))
        assert result
        return result

    async def update_mcp_health(self, mcp_id: str, status: str, error: str | None, tools: dict[str, Any] | None = None) -> None:
        async with self.pool.connection() as conn:
            await conn.execute("UPDATE platform_mcp_servers SET health_status=%s, last_error=%s, tools=COALESCE(%s, tools), last_checked_at=now(), updated_at=now() WHERE id=%s", (status, error, _json(tools) if tools is not None else None, mcp_id))
            await conn.commit()

    async def list_skills(self) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            result = await conn.execute("SELECT id, name, path, description, trigger_text, version, content_hash, validation_status, enabled, updated_at FROM platform_skills ORDER BY updated_at DESC")
            return [self._skill_row(row) for row in await result.fetchall()]

    async def list_app_users(self) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            result = await conn.execute(
                "SELECT u.id, u.username, u.department_id, d.name, d.enabled "
                "FROM app_users u LEFT JOIN platform_departments d ON d.id=u.department_id "
                "ORDER BY u.username"
            )
            items = []
            for row in await result.fetchall():
                roles = await conn.execute(
                    "SELECT r.id, r.name, r.enabled FROM app_user_roles ur "
                    "JOIN platform_roles r ON r.id=ur.role_id WHERE ur.user_id=%s ORDER BY r.name",
                    (row[0],),
                )
                direct_groups = await conn.execute(
                    "SELECT g.id, g.name, g.enabled FROM user_permission_groups ug "
                    "JOIN permission_groups g ON g.id=ug.group_id "
                    "WHERE ug.user_id=%s ORDER BY g.name", (row[0],),
                )
                items.append({
                    "id": str(row[0]), "username": row[1],
                    "department_id": str(row[2]) if row[2] else None,
                    "department_name": row[3], "department_enabled": row[4],
                    "roles": [{"id": str(item[0]), "name": item[1], "enabled": item[2]} for item in await roles.fetchall()],
                    "direct_groups": [{"id": str(item[0]), "name": item[1], "enabled": item[2]} for item in await direct_groups.fetchall()],
                })
            return items

    async def list_departments(self) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            result = await conn.execute(
                "SELECT id,name,description,enabled FROM platform_departments ORDER BY name"
            )
            items = []
            for row in await result.fetchall():
                groups = await conn.execute(
                    "SELECT group_id FROM department_permission_groups WHERE department_id=%s ORDER BY group_id",
                    (row[0],),
                )
                items.append({"id": str(row[0]), "name": row[1], "description": row[2],
                              "enabled": row[3], "group_ids": [str(item[0]) for item in await groups.fetchall()]})
            return items

    async def list_roles(self) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            result = await conn.execute("SELECT id,name,description,enabled FROM platform_roles ORDER BY name")
            items = []
            for row in await result.fetchall():
                groups = await conn.execute(
                    "SELECT group_id FROM role_permission_groups WHERE role_id=%s ORDER BY group_id",
                    (row[0],),
                )
                items.append({"id": str(row[0]), "name": row[1], "description": row[2],
                              "enabled": row[3], "group_ids": [str(item[0]) for item in await groups.fetchall()]})
            return items

    async def save_organization_resource(
        self, kind: str, payload: dict[str, Any], resource_id: str | None = None
    ) -> dict[str, Any]:
        """Create/update one Department or Role; grant links are managed by permission groups."""
        config = {
            "department": "platform_departments",
            "role": "platform_roles",
        }
        if kind not in config:
            raise ValueError("不支持的组织资源类型")
        table = config[kind]
        target = UUID(resource_id) if resource_id else uuid4()
        async with self.pool.connection() as conn:
            if resource_id:
                exists = await conn.execute(f"SELECT 1 FROM {table} WHERE id=%s", (target,))
                if not await exists.fetchone():
                    raise KeyError("部门或角色不存在")
            await conn.execute(
                f"INSERT INTO {table}(id,name,description,enabled) VALUES (%s,%s,%s,%s) "
                "ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, "
                "enabled=EXCLUDED.enabled, updated_at=now()",
                (target, payload["name"].strip(), payload.get("description", "").strip(), payload.get("enabled", True)),
            )
            await conn.commit()
        resources = await (self.list_departments() if kind == "department" else self.list_roles())
        return next(item for item in resources if item["id"] == str(target))

    async def delete_organization_resource(self, kind: str, resource_id: str) -> None:
        table = {"department": "platform_departments", "role": "platform_roles"}.get(kind)
        if not table:
            raise ValueError("不支持的组织资源类型")
        async with self.pool.connection() as conn:
            result = await conn.execute(f"DELETE FROM {table} WHERE id=%s", (UUID(resource_id),))
            if result.rowcount == 0:
                raise KeyError("部门或角色不存在")
            await conn.commit()

    async def set_user_organization(
        self, user_id: str, department_id: str | None, role_ids: list[str]
    ) -> dict[str, Any]:
        user = UUID(user_id)
        department = UUID(department_id) if department_id else None
        roles = list(dict.fromkeys(UUID(str(value)) for value in role_ids))
        async with self.pool.connection() as conn:
            exists = await conn.execute("SELECT department_id FROM app_users WHERE id=%s", (user,))
            current_user = await exists.fetchone()
            if not current_user:
                raise KeyError("用户不存在")
            current_department = current_user[0]
            if department and department != current_department:
                result = await conn.execute("SELECT 1 FROM platform_departments WHERE id=%s AND enabled=true", (department,))
                if not await result.fetchone():
                    raise KeyError("部门不存在或已停用")
            if roles:
                result = await conn.execute("SELECT id FROM platform_roles WHERE id=ANY(%s) AND enabled=true", (roles,))
                enabled_roles = {row[0] for row in await result.fetchall()}
                current_roles_result = await conn.execute("SELECT role_id FROM app_user_roles WHERE user_id=%s", (user,))
                current_roles = {row[0] for row in await current_roles_result.fetchall()}
                if not set(roles).issubset(enabled_roles | current_roles):
                    raise KeyError("角色不存在或已停用")
            await conn.execute("UPDATE app_users SET department_id=%s WHERE id=%s", (department, user))
            await conn.execute("DELETE FROM app_user_roles WHERE user_id=%s", (user,))
            for role_id in roles:
                await conn.execute("INSERT INTO app_user_roles(user_id,role_id) VALUES (%s,%s)", (user, role_id))
            await conn.commit()
        return {"user_id": str(user), "department_id": str(department) if department else None,
                "role_ids": [str(role_id) for role_id in roles]}

    async def list_permission_groups(self) -> list[dict[str, Any]]:
        async with self.pool.connection() as conn:
            groups_result = await conn.execute(
                "SELECT id, name, description, enabled, created_at, updated_at, group_type "
                "FROM permission_groups ORDER BY name"
            )
            groups = await groups_result.fetchall()
            items = []
            for row in groups:
                group_id = row[0]
                users = await conn.execute(
                    "SELECT user_id FROM user_permission_groups WHERE group_id=%s ORDER BY user_id",
                    (group_id,),
                )
                roles = await conn.execute(
                    "SELECT role_id FROM role_permission_groups WHERE group_id=%s ORDER BY role_id",
                    (group_id,),
                )
                departments = await conn.execute(
                    "SELECT department_id FROM department_permission_groups WHERE group_id=%s ORDER BY department_id",
                    (group_id,),
                )
                skills = await conn.execute(
                    "SELECT skill_id FROM group_skills WHERE group_id=%s ORDER BY skill_id",
                    (group_id,),
                )
                mcp_tools = await conn.execute(
                    "SELECT mcp_id, tool_key FROM group_mcp_tools WHERE group_id=%s ORDER BY mcp_id, tool_key",
                    (group_id,),
                )
                agents = await conn.execute(
                    "SELECT agent_id FROM agent_access_groups WHERE group_id=%s ORDER BY agent_id",
                    (group_id,),
                )
                items.append({
                    "id": str(group_id), "name": row[1], "description": row[2],
                    "enabled": row[3], "created_at": row[4], "updated_at": row[5],
                    "group_type": row[6],
                    "user_ids": [str(item[0]) for item in await users.fetchall()],
                    "role_ids": [str(item[0]) for item in await roles.fetchall()],
                    "department_ids": [str(item[0]) for item in await departments.fetchall()],
                    "skill_ids": [str(item[0]) for item in await skills.fetchall()],
                    "mcp_tools": [{"mcp_id": str(item[0]), "tool_key": item[1]} for item in await mcp_tools.fetchall()],
                    "agent_ids": [str(item[0]) for item in await agents.fetchall()],
                })
        return items

    async def save_permission_group(
        self, payload: dict[str, Any], group_id: str | None = None
    ) -> dict[str, Any]:
        target = UUID(group_id) if group_id else uuid4()
        as_uuid = lambda value: value if isinstance(value, UUID) else UUID(str(value))
        skill_ids = list(dict.fromkeys(as_uuid(value) for value in payload.get("skill_ids", [])))
        user_ids = list(dict.fromkeys(as_uuid(value) for value in (payload.get("user_ids") or [])))
        role_ids = list(dict.fromkeys(as_uuid(value) for value in payload.get("role_ids", [])))
        department_ids = list(dict.fromkeys(as_uuid(value) for value in payload.get("department_ids", [])))
        mcp_tools = list({
            (as_uuid(item["mcp_id"]), item["tool_key"])
            for item in payload.get("mcp_tools", [])
            if item.get("mcp_id") and item.get("tool_key")
        })
        group_type = payload.get("group_type", "capability")
        if group_type not in {"capability", "agent_access"}:
            raise ValueError("无效的权限组类型")
        agent_ids = list(dict.fromkeys(as_uuid(value) for value in payload.get("agent_ids", [])))
        if group_type == "capability" and agent_ids:
            raise ValueError("能力组不能关联智能体")
        if group_type == "agent_access" and (skill_ids or mcp_tools):
            raise ValueError("智能体访问组不能授权 Skill 或 MCP 工具")
        async with self.pool.connection() as conn:
            if group_id:
                existing = await conn.execute("SELECT group_type FROM permission_groups WHERE id=%s FOR UPDATE", (target,))
                existing_row = await existing.fetchone()
                if not existing_row:
                    raise KeyError("权限组不存在")
                if "group_type" not in payload:
                    group_type = existing_row[0]
                if existing_row[0] != group_type:
                    raise ValueError("权限组类型创建后不可更改")
            await conn.execute(
                "INSERT INTO permission_groups (id,name,description,enabled,group_type) VALUES (%s,%s,%s,%s,%s) "
                "ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, "
                "enabled=EXCLUDED.enabled, updated_at=now()",
                (target, payload["name"].strip(), payload.get("description", "").strip(), payload.get("enabled", True), group_type),
            )
            if "user_ids" in payload and payload["user_ids"] is not None:
                await conn.execute("DELETE FROM user_permission_groups WHERE group_id=%s", (target,))
                for user_id in user_ids:
                    await conn.execute("INSERT INTO user_permission_groups(user_id,group_id) VALUES (%s,%s)", (user_id, target))
            for key, table, column, values, resource_table in (
                ("role_ids", "role_permission_groups", "role_id", role_ids, "platform_roles"),
                ("department_ids", "department_permission_groups", "department_id", department_ids, "platform_departments"),
            ):
                if key in payload:
                    if values:
                        found_result = await conn.execute(f"SELECT id FROM {resource_table} WHERE id=ANY(%s)", (values,))
                        if {row[0] for row in await found_result.fetchall()} != set(values):
                            raise KeyError("角色或部门不存在")
                    await conn.execute(f"DELETE FROM {table} WHERE group_id=%s", (target,))
                    for value in values:
                        await conn.execute(f"INSERT INTO {table}({column},group_id) VALUES (%s,%s)", (value, target))
            for table in ("group_skills", "group_mcp_tools"):
                await conn.execute(f"DELETE FROM {table} WHERE group_id=%s", (target,))
            if "agent_ids" in payload or group_type == "capability":
                if agent_ids:
                    found_result = await conn.execute(
                        "SELECT id FROM platform_agents WHERE id=ANY(%s) AND status='published'",
                        (agent_ids,),
                    )
                    if {row[0] for row in await found_result.fetchall()} != set(agent_ids):
                        raise KeyError("只能关联已发布的智能体")
                if agent_ids:
                    valid_groups = await conn.execute(
                        "SELECT id FROM permission_groups WHERE id=%s AND group_type='agent_access'", (target,)
                    )
                    if not await valid_groups.fetchone():
                        raise ValueError("只有智能体访问组可以关联智能体")
                await conn.execute("DELETE FROM agent_access_groups WHERE group_id=%s", (target,))
                for agent_id in agent_ids:
                    await conn.execute("INSERT INTO agent_access_groups(agent_id,group_id) VALUES (%s,%s)", (agent_id, target))
                if agent_ids:
                    # Linking an Agent to an access group makes it restricted;
                    # removing its last group never silently makes it public.
                    await conn.execute(
                        "UPDATE platform_agents SET access_mode='restricted' WHERE id=ANY(%s)",
                        (agent_ids,),
                    )
            for skill_id in skill_ids:
                await conn.execute("INSERT INTO group_skills(group_id,skill_id) VALUES (%s,%s)", (target, skill_id))
            for mcp_id, tool_key in mcp_tools:
                await conn.execute("INSERT INTO group_mcp_tools(group_id,mcp_id,tool_key) VALUES (%s,%s,%s)", (target, mcp_id, tool_key))
            await conn.commit()
        groups = await self.list_permission_groups()
        return next(item for item in groups if item["id"] == str(target))

    async def set_user_permission_groups(
        self, user_id: str, group_ids: list[str]
    ) -> list[str]:
        """Replace one user's group memberships atomically."""
        user = UUID(user_id)
        groups = list(dict.fromkeys(UUID(group_id) for group_id in group_ids))
        async with self.pool.connection() as conn:
            user_result = await conn.execute("SELECT 1 FROM app_users WHERE id=%s", (user,))
            if not await user_result.fetchone():
                raise KeyError("用户不存在")
            if groups:
                group_result = await conn.execute(
                    "SELECT id FROM permission_groups WHERE id = ANY(%s)", (groups,)
                )
                found = {row[0] for row in await group_result.fetchall()}
                if found != set(groups):
                    raise KeyError("权限组不存在")
            await conn.execute("DELETE FROM user_permission_groups WHERE user_id=%s", (user,))
            for group_id in groups:
                await conn.execute(
                    "INSERT INTO user_permission_groups(user_id,group_id) VALUES (%s,%s)",
                    (user, group_id),
                )
            await conn.commit()
        return [str(group_id) for group_id in groups]

    async def set_organization_permission_groups(
        self, kind: str, subject_id: str, group_ids: list[str]
    ) -> list[str]:
        """Replace role/department grants without modifying group resources."""
        tables = {
            "roles": ("platform_roles", "role_permission_groups", "role_id"),
            "departments": ("platform_departments", "department_permission_groups", "department_id"),
        }
        if kind not in tables:
            raise ValueError("无效的授权对象类型")
        resource_table, link_table, column = tables[kind]
        subject = UUID(subject_id)
        groups = list(dict.fromkeys(UUID(group_id) for group_id in group_ids))
        async with self.pool.connection() as conn:
            result = await conn.execute(
                f"SELECT 1 FROM {resource_table} WHERE id=%s FOR UPDATE", (subject,)
            )
            if not await result.fetchone():
                raise KeyError("角色或部门不存在")
            if groups:
                result = await conn.execute(
                    "SELECT id FROM permission_groups WHERE id=ANY(%s)", (groups,)
                )
                if {row[0] for row in await result.fetchall()} != set(groups):
                    raise KeyError("权限组不存在")
            await conn.execute(f"DELETE FROM {link_table} WHERE {column}=%s", (subject,))
            for group in groups:
                await conn.execute(
                    f"INSERT INTO {link_table}({column},group_id) VALUES (%s,%s)",
                    (subject, group),
                )
            await conn.commit()
        return [str(group) for group in groups]

    async def delete_permission_group(self, group_id: str) -> None:
        async with self.pool.connection() as conn:
            result = await conn.execute("DELETE FROM permission_groups WHERE id=%s", (group_id,))
            if result.rowcount == 0:
                raise KeyError("权限组不存在")
            await conn.commit()

    async def effective_permissions(self, user_id: str) -> dict[str, set[Any]]:
        """Union direct, department, and role grants from enabled groups."""
        async with self.pool.connection() as conn:
            skills = await conn.execute(
                "SELECT DISTINCT gs.skill_id FROM group_skills gs "
                "JOIN permission_groups g ON g.id=gs.group_id "
                "WHERE gs.group_id IN ("
                "SELECT group_id FROM user_permission_groups WHERE user_id=%s UNION "
                "SELECT dpg.group_id FROM department_permission_groups dpg "
                "JOIN app_users u ON u.department_id=dpg.department_id "
                "JOIN platform_departments d ON d.id=dpg.department_id AND d.enabled=true WHERE u.id=%s UNION "
                "SELECT rpg.group_id FROM role_permission_groups rpg "
                "JOIN app_user_roles ur ON ur.role_id=rpg.role_id "
                "JOIN platform_roles r ON r.id=rpg.role_id AND r.enabled=true WHERE ur.user_id=%s"
                ") AND g.enabled=true AND g.group_type='capability'", (user_id, user_id, user_id)
            )
            mcp_tools = await conn.execute(
                "SELECT DISTINCT mt.mcp_id, mt.tool_key FROM group_mcp_tools mt "
                "JOIN permission_groups g ON g.id=mt.group_id "
                "WHERE mt.group_id IN ("
                "SELECT group_id FROM user_permission_groups WHERE user_id=%s UNION "
                "SELECT dpg.group_id FROM department_permission_groups dpg "
                "JOIN app_users u ON u.department_id=dpg.department_id "
                "JOIN platform_departments d ON d.id=dpg.department_id AND d.enabled=true WHERE u.id=%s UNION "
                "SELECT rpg.group_id FROM role_permission_groups rpg "
                "JOIN app_user_roles ur ON ur.role_id=rpg.role_id "
                "JOIN platform_roles r ON r.id=rpg.role_id AND r.enabled=true WHERE ur.user_id=%s"
                ") AND g.enabled=true AND g.group_type='capability'", (user_id, user_id, user_id)
            )
            return {
                "skill_ids": {str(row[0]) for row in await skills.fetchall()},
                "mcp_tools": {(str(row[0]), row[1]) for row in await mcp_tools.fetchall()},
            }

    async def get_skill(self, skill_id: str) -> dict[str, Any] | None:
        async with self.pool.connection() as conn:
            result = await conn.execute("SELECT id, name, path, description, trigger_text, version, content_hash, validation_status, enabled, updated_at FROM platform_skills WHERE id=%s", (skill_id,))
            row = await result.fetchone()
        return self._skill_row(row) if row else None

    async def save_skill(self, payload: dict[str, Any], skill_id: str | None = None) -> dict[str, Any]:
        target = UUID(skill_id) if skill_id else uuid4()
        async with self.pool.connection() as conn:
            await conn.execute(
                """
                INSERT INTO platform_skills (id, name, path, description, trigger_text, version, content_hash, validation_status, enabled)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, path=EXCLUDED.path,
                    description=EXCLUDED.description, trigger_text=EXCLUDED.trigger_text,
                    version=EXCLUDED.version, content_hash=EXCLUDED.content_hash,
                    validation_status=EXCLUDED.validation_status, enabled=EXCLUDED.enabled, updated_at=now()
                """,
                (target, payload["name"], payload["path"], payload.get("description", ""), payload.get("trigger", ""), payload.get("version", "1.0.0"), payload.get("content_hash"), payload.get("validation_status", "unknown"), payload.get("enabled", True)),
            )
            await conn.commit()
        result = await self.get_skill(str(target))
        assert result
        return result
