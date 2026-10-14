# 权限模型决策记录

更新时间：2026-10-14

## 设计目标

用权限组复用 Skill 与 MCP 工具授权；用户可直接加入权限组，也可通过所属部门或多个角色间接获得权限组。三种来源并集生效并去重，不要求用户必须经过角色或部门。

## 关系与职责

```text
用户 ──所属一个部门──> 部门 ──关联多个──> 权限组 ──授权──> Skill
  │                         │                         └────> MCP Server 的具体工具
  ├──拥有多个角色────> 角色 ──关联多个──┘
  └──直接加入多个权限组────────────────┘

Agent 版本 ──tool_policies──> 内置工具策略（auto / approval / disabled）
Agent 版本 ──配置选择──────> Skills、MCP 工具
```

- `user_permission_groups`：用户直接分配权限组，适合例外或少量个性化授权。
- `app_users.department_id`、`app_user_roles`：用户组织归属；每个用户至多属于一个部门，可拥有多个角色。
- `department_permission_groups`、`role_permission_groups`：将权限组批量映射到部门或角色。
- `group_skills`、`group_mcp_tools`：权限组实际授予的能力；MCP 以具体 server/tool 为粒度。
- 有效授权查询合并直接用户、启用部门、启用角色所关联的启用权限组，Skill/MCP 结果分别去重。停用部门或角色不会继续贡献继承授权；停用权限组会立即撤销该组授权。
- 用户管理页编辑部门/角色并展示授权来源；权限组页分别维护用户、角色、部门分配对象，以及 Skill、MCP 能力，避免把对象归属和能力清单混在一起。

## 内置工具不按用户/权限组授权

内置工具（如 `ls`、`read_file`、`write_file`、`grep`、`execute`）是 Agent 运行能力，授权策略属于 Agent 配置，并随 Agent 版本保存于 `tool_policies`。Agent 编辑者决定工具是自动运行、需要人工审核还是禁用。

因此，`group_builtin_tools` 不再创建；仓储启动时会删除旧表（若存在）。旧表中的记录不迁移，因为内置工具的唯一配置来源是各 Agent 版本的 `tool_policies`。

## 运行时约束

有效授权表示用户“拥有”某项可用能力，不代表每个 Agent 都自动加载它。运行时仍要求 Agent 配置显式选择对应 Skill/MCP；最终能力是用户有效授权与 Agent 配置选择的交集。这个交集只用于运行时能力门控，不改变各授权来源之间的并集规则。

写入、编辑、删除等内置操作默认要求审核，命令执行默认禁用；历史会话继续使用绑定版本的 Agent 策略。
