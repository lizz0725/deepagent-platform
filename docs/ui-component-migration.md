# Ant Design 组件迁移

## 范围与顺序

用户已选择 Ant Design + Ant Design X，覆盖 DESIGN.md 原先不引入 UI 框架的限制。
采用渐进替换，保留后台信息架构、浅色主题、AG-UI 状态及 API 数据结构。

第一阶段：

1. 用现有单元、历史切换、异步图形布局和图表浏览器测试锁定行为。
2. 安装固定版本 antd 6.6.5 / @ant-design/x 2.9.0，配置中文 locale、主题 token。
3. 用 Button、Input、Select、Checkbox/Switch、Modal 等替换登录和后台通用控件；
   保留配置字段、保存/发布和危险操作二次确认流程。
4. 用 X Sender / Bubble 接入已有聊天内容，保持 ChatScrollArea 唯一控制滚动，
   不启用历史打字动画；保留 Streamdown、ECharts、Mermaid、工具与人工审批状态。
5. 用 Modal、Slider、InputNumber 替换图形放大弹框和控件，缩放仅作用于画布。
6. 删除被组件接管的基础控件 CSS；保留业务布局、Markdown、图表与画布手势 CSS。
7. 验证控件交互、中文输入法、后台配置、图表和历史滚动，构建生产静态资源。

后续阶段：侧栏导航、资源卡片、统计卡片及领域工具卡，按业务区逐个替换。
普通 CSS 仍负责产品布局和可视化，目标不是清空所有 CSS。

## 风险与兼容边界

- 原生控件的全局 CSS 和多层浅色覆盖可能污染 Ant 组件，删除已迁移控件的规则。
- Select 的 onChange 接收值而非 DOM event；Button 的 HTML 类型使用 htmlType。
- Portal 弹框需直接继承 ConfigProvider 主题，避免依赖父页面 class 的配色。
- Sender 发送/取消分别调用已有方法，输入法组合期间不能发送。
- 本轮不清理业务解析中的兼容分支和错误处理，不改变运行时或持久化协议。

## 验证

第一阶段完成（2026-10-12）：登录与后台基础控件、危险操作弹框、反馈提示、
聊天 Sender / Bubble、图形 Modal / Slider / InputNumber 已迁移。
删除原有基础控件的 298 条 CSS 声明，统一通过 UiProvider 配置中文与浅色主题。

验证结果：

- 单元测试 8 项、TypeScript 检查、git diff --check 通过。
- Markdown / 图形回归通过：多图保留、放大弹框、连续缩放、手势平移与关闭恢复。
- 聊天流式回归通过：11 张图形、自动跟随、手动暂停跟随及历史回放。
- 历史切换、异步图形布局两套回归通过，最终可见底部间距为 0。
- 新增 UI 回归通过：模型/智能体/MCP 配置、危险操作确认、中文输入法、
  Shift+Enter 换行、Enter 单次发送和停止。
- 登录、选择弹框、后台表单、聊天输入区截图人工检查通过。
- 生产构建通过；构建仍提示大型 JS chunk，后续可单独优化加载体积。
- 本地服务健康检查通过，聊天与 /admin 页面均返回 HTTP 200。

浏览器测试使用 mock API / mock AG-UI，不消耗模型调用，不改写真实资源。
测试命令集中在 frontend/package.json，新增 npm run test:ui:browser。

下一阶段优先迁移侧栏导航及资源列表/卡片，再处理统计卡片和领域工具卡。

## 首轮界面反馈修复

- 后台导航：Ant Button 默认居中，而选中项额外的箭头使内容向左挤。
  固定左对齐、图标宽度和文字区域，箭头单独靠右；5 项切换前后图标/文字横坐标不变。
- 选择题：AG-UI LangGraph 适配器将原始 interrupt 数据保存在 metadata.langgraph.raw，
  旧前端读取 value，导致问题与 options 丢失并落入审批视图。
  修正解析，只有包含 action_requests 的工具审核显示批准/拒绝；提问显示
  Radio/Checkbox 选项及可选自定义回答，提交 selected/custom 恢复对话。
- 新增 test:nav:browser、test:interrupt:browser 与 interrupt 解析单元回归。
- 中断时间线：恢复执行不再追加到带提问/审批卡片的旧消息中，而是新建后续消息。
  已提交卡片留在原提问之后，后续文字、工具调用和下一次提问排在它之后；
  恢复后补发的旧工具结果仍按 toolCallId 更新原工具卡片。

参考：[Ant Design](https://ant.design/components/overview/)、
[Ant Design X](https://x.ant.design/components/overview/)。
