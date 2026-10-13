async (page) => {
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  const model = { id: 'model-test', provider: 'deepseek', model_name: 'deepseek-chat', display_name: '测试模型', base_url: '', enabled: true, has_api_key: true, config: {} }
  const agent = { id: 'agent-test', name: '测试智能体', icon: '✦', description: '组件迁移测试', status: 'published', version: 7, model_id: model.id, config: { system_prompt: '测试提示词', backend: { type: 'project', virtual_mode: true }, summary: { enabled: false }, subagents: [], memory_paths: [], mcp_ids: [], skill_ids: [] } }
  const mcp = { id: 'mcp-test', name: '测试工具', transport: 'http', endpoint: 'https://mcp.example.test', command: '', args: [], timeout_ms: 30000, headers: {}, enabled: true, health_status: 'healthy', tools: {} }

  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = path === '/api/admin/providers' ? { items: [{ id: 'deepseek', name: 'DeepSeek', base_url: '' }] }
      : path === '/api/admin/models' ? { items: [model] }
      : path === '/api/admin/agents' || path === '/api/agents' ? { items: [agent] }
      : path.endsWith('/versions') ? { items: [] }
      : path === '/api/admin/mcps' ? { items: [mcp] }
      : path === '/api/admin/skills' ? { items: [] }
      : path === '/api/me' ? { id: 'tester', username: 'tester' }
      : {}
    await route.fulfill({ json })
  })

  const assert = (condition, message) => { if (!condition) throw new Error(message) }
  const origin = new URL(page.url()).origin
  const appPath = new URL(page.url()).pathname

  await page.addInitScript(() => {
    if (new URLSearchParams(location.search).has('admin-nav-test')) history.replaceState(null, '', '/admin')
  })
  await page.goto(origin + appPath + '?admin-nav-test=1')

  const labels = ['总览工作台', '智能体配置', '模型资源', 'MCP 工具连接', 'Skills 能力包']
  const snapshots = []

  for (const label of labels) {
    await page.getByRole('menuitem', { name: label, exact: true }).click()
    await page.locator('.admin-topbar h1').filter({ hasText: label }).waitFor()
    const rows = await page.evaluate((items) => items.map((item) => {
      const button = [...document.querySelectorAll('.admin-nav .ant-menu-item')].find((node) => node.textContent.includes(item))
      const icon = button?.querySelector('svg')
      const text = button?.querySelector('.ant-menu-title-content')
      const buttonBox = button?.getBoundingClientRect()
      const iconBox = icon?.getBoundingClientRect()
      const textBox = text?.getBoundingClientRect()
      return {
        label: item,
        active: button?.classList.contains('ant-menu-item-selected') || false,
        buttonX: buttonBox?.x ?? null,
        iconX: iconBox?.x ?? null,
        textX: textBox?.x ?? null,
      }
    }), labels)
    const iconXs = rows.map((row) => row.iconX)
    const textXs = rows.map((row) => row.textX)
    const iconSpread = Math.max(...iconXs) - Math.min(...iconXs)
    const textSpread = Math.max(...textXs) - Math.min(...textXs)
    assert(iconSpread <= 0.5, `${label} active state misaligns nav icons by ${iconSpread}px: ${JSON.stringify(rows)}`)
    assert(textSpread <= 0.5, `${label} active state misaligns nav text by ${textSpread}px: ${JSON.stringify(rows)}`)
    snapshots.push({ active: label, iconX: iconXs[0], textX: textXs[0], iconSpread, textSpread })
  }

  await page.screenshot({ path: '/Users/ray/dev/projects/deepagent-demo/output/admin-nav-alignment.png', fullPage: true })
  assert(errors.length === 0, 'Uncaught browser errors: ' + errors.join('; '))
  return { passed: true, checks: snapshots }
}
