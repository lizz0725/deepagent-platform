async (page) => {
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const mutations = []
  const model = { id: 'model-test', provider: 'deepseek', model_name: 'deepseek-chat', display_name: '测试模型', base_url: 'https://api.example.test/v1', enabled: true, has_api_key: true, config: { temperature: 0.3, timeout: 120, custom_setting: 'preserve', models_url: 'https://api.example.test/models', balance_url: 'https://api.example.test/balance' } }
  const agent = { id: 'agent-test', name: '测试智能体', icon: '✦', description: '组件迁移测试用较长智能体描述，用于验证描述固定两行展示并在悬停时保留完整全文内容。第三行应该被省略，不继续撑高卡片。', status: 'published', version: 7, model_id: model.id, config: { system_prompt: '保留提示词', mcp_ids: ['mcp-test'], skill_ids: ['skill-one', 'skill-two'], backend: { type: 'project', virtual_mode: true }, summary: { enabled: true, trigger: [['tokens', 800000]], keep: ['messages', 20], trim_tokens_to_summarize: 4000 }, subagents: [], memory_paths: ['/memories/user'] } }
  const mcp = { id: 'mcp-test', name: '测试工具', transport: 'http', endpoint: 'https://mcp.example.test', command: '', args: [], timeout_ms: 30000, headers: { 'X-Test': 'preserve' }, enabled: true, health_status: 'healthy', tools: {} }
  const conversation = { thread_id: 'ui-test', title: '输入框回归', agent_id: agent.id, agent_version: 7, updated_at: '2026-10-13T08:30:00+08:00' }
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET') {
      const body = request.postDataJSON()
      mutations.push({ method: request.method(), path, body })
      await route.fulfill({ json: { id: path.includes('/agents') ? agent.id : model.id, version: 8, ...body } })
      return
    }
    const json = path === '/api/admin/providers' ? { items: [{ id: 'deepseek', name: 'DeepSeek', base_url: 'https://api.deepseek.test/v1' }, { id: 'openai', name: 'OpenAI', base_url: 'https://api.openai.test/v1' }] }
      : path === '/api/admin/models' ? { items: [model] }
      : path === '/api/admin/agents' || path === '/api/agents' ? { items: [agent] }
      : path === '/api/admin/agents/agent-test' ? agent
      : path.endsWith('/versions') ? { items: [] }
      : path === '/api/admin/mcps' ? { items: [mcp] }
      : path === '/api/admin/skills' ? { items: [] }
      : path === '/api/me' ? { id: 'tester', username: 'tester' }
      : path === '/api/conversations' ? [conversation]
      : path.endsWith('/messages') ? { conversation, messages: [] } : {}
    await route.fulfill({ json })
  })
  const assert = (condition, message) => { if (!condition) throw new Error(message) }
  const changeSelect = async (name, option) => {
    await page.getByRole('combobox', { name, exact: true }).click()
    await page.getByText(option, { exact: true }).filter({ visible: true }).last().click()
  }
  const origin = new URL(page.url()).origin
  const appPath = new URL(page.url()).pathname
  // Vite's configured /static/app/ base does not serve /admin. Match the
  // production URL before React mounts while loading the same app entry.
  await page.addInitScript(() => {
    if (new URLSearchParams(location.search).has('ui-admin-test')) history.replaceState(null, '', '/admin')
  })
  await page.goto(origin + appPath + '?ui-admin-test=1')
  await page.getByRole('menuitem', { name: '智能体配置', exact: true }).click()
  const agentCard = page.locator('.agent-resource').filter({ hasText: '测试智能体' })
  await agentCard.waitFor()
  assert((await agentCard.innerText()).includes('1 MCP') && (await agentCard.innerText()).includes('2 Skill'), 'Agent resource counts did not read the saved config selections')
  assert(await agentCard.locator('.agent-card-top-meta .agent-version').innerText() === 'v7', 'Agent version is not displayed in the upper-right metadata row')
  const description = agentCard.locator('p')
  const descriptionStyle = await description.evaluate(element => ({ clamp: getComputedStyle(element).webkitLineClamp, height: getComputedStyle(element).height, title: element.title }))
  assert(descriptionStyle.clamp === '2' && descriptionStyle.title === agent.description, 'Agent description is not clamped to two lines with its full text available on hover')
  const publishedBadge = agentCard.locator('.state-badge.published')
  const badgeStyle = await publishedBadge.evaluate(element => ({ background: getComputedStyle(element).backgroundColor, color: getComputedStyle(element).color }))
  assert(badgeStyle.background === 'rgb(240, 245, 242)' && badgeStyle.color === 'rgb(82, 117, 98)', 'Published badge does not use the softened admin palette')
  await page.getByRole('menuitem', { name: '模型资源', exact: true }).click()
  await page.getByRole('button', { name: '详情与测试', exact: true }).click()
  await page.getByLabel('显示名称', { exact: true }).fill('测试模型修改')
  await page.getByLabel('Temperature', { exact: true }).fill('0.7')
  await page.getByRole('heading', { name: '模型详情与测试', exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: '/Users/ray/dev/projects/deepagent-demo/output/antd-ui-model-form.png', fullPage: true })
  await page.getByRole('button', { name: '保存模型', exact: true }).click()
  await page.getByRole('button', { name: '详情与测试', exact: true }).waitFor()
  let payload = mutations.find(item => item.path === '/api/admin/models/model-test' && item.method === 'PUT')?.body
  assert(payload?.api_key === '' && payload.model_id === model.id, 'Model edit must keep the existing key and model ID')
  assert(payload.provider === 'deepseek' && payload.config.custom_setting === 'preserve' && payload.config.temperature === 0.7 && payload.display_name === '测试模型修改', 'Model edit lost provider or configuration')
  await page.getByRole('button', { name: '详情与测试', exact: true }).click()
  await changeSelect('模型供应商', 'OpenAI')
  await page.getByRole('button', { name: '保存模型', exact: true }).click()
  await page.getByRole('button', { name: '详情与测试', exact: true }).waitFor()
  payload = mutations.filter(item => item.path === '/api/admin/models/model-test').at(-1).body
  assert(payload.provider === 'openai' && payload.base_url === 'https://api.openai.test/v1' && payload.config.custom_setting === 'preserve' && !('models_url' in payload.config) && !('balance_url' in payload.config), 'Provider selection did not reset vendor-specific endpoints correctly')
  await page.getByRole('button', { name: '删除 测试模型', exact: true }).click()
  let dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /继续删除/ }).click()
  await dialog.getByLabel('模型显示名称', { exact: true }).fill('错误名称')
  assert(await dialog.getByRole('button', { name: /永久删除模型/ }).isDisabled(), 'Wrong model name permits deletion')
  await dialog.getByLabel('模型显示名称', { exact: true }).fill('测试模型')
  assert(await dialog.getByRole('button', { name: /永久删除模型/ }).isEnabled(), 'Correct model name does not permit deletion')
  await dialog.getByRole('button', { name: /^(Close|关闭)$/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert(!mutations.some(item => item.method === 'DELETE'), 'Cancelling the delete dialog issued DELETE')
  await page.getByRole('menuitem', { name: '智能体配置', exact: true }).click()
  await page.getByRole('button', { name: '编辑配置', exact: true }).click()
  await changeSelect('压缩后保留', '上下文比例')
  await page.getByLabel('保留比例（%）').fill('35')
  await page.getByRole('checkbox', { name: '启用上下文摘要', exact: true }).uncheck()
  const subagents = [{ name: 'researcher', description: '负责检索', system_prompt: '检索资料' }]
  await page.getByLabel('Subagents 配置（JSON 数组）').fill(JSON.stringify(subagents))
  await page.getByLabel('记忆路径', { exact: true }).click()
  await page.getByRole('button', { name: '保存草稿', exact: true }).click()
  await page.getByRole('heading', { name: '智能体列表', exact: true }).waitFor()
  payload = mutations.find(item => item.path === '/api/admin/agents/agent-test' && item.method === 'PUT')?.body
  assert(payload?.model_id === model.id && payload.expected_version === 7 && payload.system_prompt === '保留提示词', 'Agent save lost model, version, or system prompt')
  assert(payload.summary.keep[0] === 'fraction' && payload.summary.keep[1] === 0.35 && payload.summary.enabled === false, 'Summary select/checkbox did not preserve the fraction schema')
  assert(JSON.stringify(payload.subagents) === JSON.stringify(subagents), 'Subagent textarea did not commit parsed JSON before saving')
  await page.getByRole('menuitem', { name: 'MCP 工具连接', exact: true }).click()
  await page.getByRole('button', { name: '详情', exact: true }).click()
  await changeSelect('传输方式', 'stdio')
  await page.getByLabel('Command', { exact: true }).fill('python')
  await page.getByLabel('Args', { exact: true }).fill('server.py --test')
  await page.getByLabel('请求头（JSON）', { exact: true }).fill(JSON.stringify({ 'X-Test': 'preserve', Authorization: 'Bearer test-token' }, null, 2))
  await page.getByLabel('超时时间（毫秒）', { exact: true }).fill('45000')
  await page.getByRole('button', { name: '保存连接', exact: true }).click()
  await page.getByRole('button', { name: '详情', exact: true }).waitFor()
  payload = mutations.find(item => item.path === '/api/admin/mcps/mcp-test')?.body
  assert(payload?.transport === 'stdio' && payload.command === 'python' && JSON.stringify(payload.args) === '["server.py","--test"]' && payload.timeout_ms === 45000 && payload.headers['X-Test'] === 'preserve' && payload.headers.Authorization === 'Bearer test-token', 'MCP selection or fields changed the connection schema or dropped saved headers')
  await page.goto(origin + appPath)
  await page.getByRole('button', { name: /输入框回归/ }).hover()
  const conversationTimeTooltip = page.getByRole('tooltip')
  await conversationTimeTooltip.waitFor()
  assert((await conversationTimeTooltip.innerText()).includes('最近活动：'), 'Conversation hover does not show the session time')
  const tooltipStyle = await conversationTimeTooltip.evaluate(element => ({
    background: getComputedStyle(element).backgroundColor,
    fontSize: getComputedStyle(element).fontSize,
    borderRadius: getComputedStyle(element).borderRadius,
    hasArrow: Boolean(element.parentElement.querySelector('.ant-tooltip-arrow'))
  }))
  assert(tooltipStyle.background === 'rgb(255, 255, 255)' && tooltipStyle.fontSize === '12px' && tooltipStyle.borderRadius === '8px' && !tooltipStyle.hasArrow, 'Conversation time tooltip is not using the subtle sidebar style: ' + JSON.stringify(tooltipStyle))
  await page.getByRole('button', { name: /输入框回归/ }).click()
  await page.evaluate(() => {
    const originalFetch = window.fetch
    window.uiSendCount = 0
    window.fetch = (url, options) => {
      if (!String(url).endsWith('/api/agui')) return originalFetch(url, options)
      window.uiSendCount++
      return Promise.resolve(new Response(new ReadableStream({ start(controller) {
        window.uiStreamController = controller
        controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({ type: 'RUN_STARTED', threadId: 'ui-test', runId: 'ui-run' }) + '\n\n'))
      } }), { headers: { 'Content-Type': 'text/event-stream' } }))
    }
  })
  const input = page.locator('.composer textarea')
  await input.fill('中文输入')
  await input.evaluate(el => {
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '中文' }))
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 229, isComposing: true }))
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文' }))
  })
  assert(await page.evaluate(() => window.uiSendCount === 0), 'IME composition Enter sent a message')
  await input.press('Shift+Enter')
  assert((await input.inputValue()).includes('\n'), 'Shift+Enter did not create a newline')
  assert(await page.evaluate(() => window.uiSendCount === 0), 'Shift+Enter sent a message')
  await input.press('Enter')
  await page.getByRole('button', { name: '停止生成', exact: true }).waitFor()
  assert(await page.evaluate(() => window.uiSendCount === 1), 'Enter did not submit exactly once')
  await page.getByRole('button', { name: '停止生成', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.composer textarea')?.readOnly === false)
  await page.evaluate(() => window.uiStreamController.close())
  await page.screenshot({ path: '/Users/ray/dev/projects/deepagent-demo/output/antd-ui-chat-sender.png', fullPage: true })
  assert(errors.length === 0, 'Uncaught browser errors: ' + errors.join('; '))
  return { passed: true, checks: ['model key/config preserved', 'provider select resets vendor endpoints', 'two-step delete blocks wrong name and cancels safely', 'agent fraction, checkbox, subagent JSON and version preserved', 'MCP stdio args and timeout preserved', 'conversation hover shows last activity time', 'IME Enter guarded', 'Shift+Enter newline', 'single Enter submission and stop'] }
}
