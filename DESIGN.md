# Design

## Source of truth
- Status: Active
- Last refreshed: 2026-10-14
- Primary product surfaces: React 管理后台、对话工作区
- Evidence reviewed: `frontend/src/App.tsx`, `frontend/src/styles.css`, `deepagent_app/platform_config.py`, `deepagent_app/agent_runtime.py`, OpenDesign project `deep-agent-studio-admin-redesign`

## Brand
- Personality: 轻量、专业、可信的 Agent 控制台。
- Trust signals: 配置字段与后端运行时参数一一对应；保存后版本化。
- Avoid: 黑色主题、隐式修改、把运行时行为藏在不可解释的默认值中。

## Product goals
- Goals: 让管理员能够理解并配置 Agent 的模型、工具、存储和上下文摘要行为。
- Non-goals: 在前端复制 Deep Agents 的运行逻辑。
- Success signals: 页面配置可序列化、运行时无损使用，历史配置可兼容。

## Information architecture
- Primary navigation: 控制台（总览工作台）、智能体工作室（智能体配置）、资源库（模型资源、MCP 工具连接、Skills 能力包）、访问控制（权限组、用户、部门、角色）；登录、服务状态和退出放在对应的全局区域。
- Core routes/screens: `/admin` 与聊天工作区。
- Content hierarchy: Agent 基础配置 -> 运行时与存储 -> 上下文摘要 -> 工具权限。
- Resource hierarchy: 模型资源先呈现可独立管理的模型/连接记录及其目录信息；供应商信息作为每条资源的属性，不再额外形成把多个资源折叠起来的外层分组。
- Authorization hierarchy: 用户可直接关联权限组，也可从单一部门和多个角色继承权限组；三种来源并集去重。权限组编辑页将“分配对象”和“Skill/MCP 能力”分区，用户页只编辑组织归属并展示授权来源。

## Design principles
- Principle 1: 产品术语与底层 SDK 参数保持可追溯映射。
- Principle 2: 高风险或高成本行为必须显式可见。
- Tradeoffs: 高级参数放入折叠区，但不改变其持久化结构。

## Visual language
- Color: 浅色、高级、低饱和蓝紫色强调色；暖白/雾白底色，深蓝灰正文，浅蓝灰容器，青绿成功，琥珀告警；避免大面积纯黑。
- Typography: 优先使用系统无衬线字体，保证中文清晰度。
- Spacing/layout rhythm: 使用现有 `form-card`、`field-grid` 和表单间距。
- Shape/radius/elevation: 延续现有圆角卡片和轻阴影。
- Motion: 只用于加载、保存和状态反馈。
- Imagery/iconography: 复用 `lucide-react` 图标。

## Components
- Existing components to reuse: `FormSection`, `form-card`, `field-grid`, `notice`, `advanced-config`、资源卡片和状态徽章。
- New/changed components: 上下文摘要配置区、触发条件行、工具参数截断高级配置、统一危险操作确认框和顶部提示卡；权限组资源选择弹框、用户组织归属编辑，以及部门/角色管理卡片。
- OpenDesign deliverable: `Deep Agent Studio Admin 重构` 作为后台 IA、主题和配置流程的设计来源；实现前先核对其中的页面、组件和交互状态。
- Variants and states: 启用/禁用、无触发条件、多个 OR 触发条件、消息或比例保留、危险操作确认；权限来源显示直接/部门/角色，禁用部门或角色不再贡献继承授权。
- Token/component ownership: 页面组件维护交互，`platform_config.py` 维护默认值和兼容规则。

## Accessibility
- Target standard: 表单控件具备可见标签和键盘可操作性。
- Keyboard/focus behavior: 使用 Ant Design 控件与 Modal 的焦点管理，保留标签与键盘操作；聊天输入支持中文输入法与 Shift+Enter。
- Contrast/readability: 浅色背景下保证正文和辅助文字可读。
- Screen-reader semantics: 使用 label、summary 和 button 语义。
- Reduced motion and sensory considerations: 不依赖动画传达状态。

## Responsive behavior
- Supported breakpoints/devices: 延续现有桌面优先布局，并支持窄屏 field-grid 堆叠。
- Layout adaptations: 多条件触发器在窄屏按列排列。
- Touch/hover differences: 控件保持足够点击区域。

## Interaction states
- Loading: 保存按钮禁用并显示进行中状态。
- Empty: 没有触发条件时明确显示“不会自动摘要”。
- Error: JSON 或配置校验错误就地显示。
- Success: 保存后由现有 toast 反馈。
- Disabled: 关闭摘要时保留配置但运行时不挂载中间件。
- Offline/slow network, if applicable: 沿用现有 API 错误提示。

## Content voice
- Tone: 直接解释“这个字段影响什么”。
- Terminology: 页面中文名后保留 `SummarizationMiddleware` 参数名。
- Microcopy rules: 明确 OR 语义、单位和默认行为。

## Implementation constraints
- Framework/styling system: React + TypeScript + Ant Design 6 / Ant Design X 2；CSS 负责业务布局、Markdown 和图形画布。
- Design-token constraints: 用户已选择 Ant Design 方案；UiProvider 统一浅色主题、中文 locale 和控件 token。
- Performance constraints: 渐进替换基础控件，保留已有 AG-UI 状态、Streamdown、ECharts/Mermaid 和 ChatScrollArea 滚动控制。
- Compatibility constraints: 兼容旧的 `summary.trigger/keep` JSON。
- Test/screenshot expectations: 前端 typecheck/build，后端单元测试和运行时配置测试。

## Open questions
- [ ] 是否需要在 UI 中支持 trigger 的 AND 组合；当前高级 API 结构保留兼容能力，但可视化编辑器使用 OR 列表。
