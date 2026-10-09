# Open Design 工作约定

本项目的原型和 UI 风格统一由 Open Design 维护，代码仓库只负责实现和验证。

## 设计源

- 项目：`Agent Platform UI`
- Project id：`agent-platform-ui-8382`
- 对话：`7d00d47b-32d6-4ad7-bcf4-b1edd1de1330`
- 入口：`od://app/projects/agent-platform-ui-8382/conversations/7d00d47b-32d6-4ad7-bcf4-b1edd1de1330/files/chat.html`

## 产物映射

| Open Design 产物 | 代码范围 | 负责内容 |
| --- | --- | --- |
| `chat.html` | `frontend/src/App.tsx`、`frontend/src/styles.css` | 用户对话、Markdown、工具卡片、审批、提问、输入区 |
| `admin.html` | `deepagent_app/static/` 与管理页面代码 | 管理后台、模型/MCP/Skill/智能体配置 |
| `agent-platform-ui.html` | 全局布局与路由实现 | 信息架构、页面切换和整体交互参考 |
| `index.html` | 原型索引 | 页面清单和设计说明 |

## 每次 UI 开发的检查顺序

1. 在 Open Design 中打开对应文件，查看最新预览和代码产物。
2. 记录本次实现涉及的页面、组件状态和响应式断点。
3. 先复用现有 token 和组件，再实现业务行为；不要在业务组件内新增孤立视觉规则。
4. 用浏览器验证实现，并与 Open Design 预览对照桌面、窄屏、空状态、加载、错误、审批和提问场景。
5. 如果实现需要改变视觉或交互规则，先更新 Open Design，再同步代码和本文件映射。

Open Design 当前是人工读取和维护，仓库没有自动拉取或双向同步机制。
