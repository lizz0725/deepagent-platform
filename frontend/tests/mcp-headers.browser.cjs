async (page) => {
  page.setDefaultTimeout(15000)
  const mutations = []
  await page.addInitScript(() => {
    if (new URLSearchParams(location.search).has('mcp-headers-test')) history.replaceState(null, '', '/admin')
  })
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET') {
      mutations.push({ path, method: request.method(), body: request.postDataJSON() })
      await route.fulfill({ json: { id: 'mcp-test', ...request.postDataJSON() } })
      return
    }
    const json = path === '/api/me' ? { id: 'admin-test', username: 'admin', is_admin: true }
      : path === '/api/admin/mcps' ? { items: [{ id: 'mcp-test', name: 'Bing CN', transport: 'http', endpoint: 'https://mcp.example.test/mcp', timeout_ms: 30000, headers: {}, enabled: true, health_status: 'unknown', tools: {} }] }
      : {}
    await route.fulfill({ json })
  })
  const origin = new URL(page.url()).origin
  const appPath = new URL(page.url()).pathname
  await page.goto(`${origin}${appPath}?mcp-headers-test=1`)
  await page.getByRole('menuitem', { name: 'MCP 工具连接', exact: true }).click()
  await page.getByRole('button', { name: '详情', exact: true }).click()
  await page.getByLabel('请求头（JSON）', { exact: true }).fill(JSON.stringify({ Authorization: 'Bearer test-modelscope-token' }, null, 2))
  await page.getByRole('button', { name: '保存连接', exact: true }).click()
  const payload = mutations.find(item => item.path === '/api/admin/mcps/mcp-test' && item.method === 'PUT')?.body
  if (payload?.headers?.Authorization !== 'Bearer test-modelscope-token') throw new Error('Authorization header was not included in the MCP save request')
  await page.getByRole('button', { name: '详情', exact: true }).click()
  await page.getByLabel('请求头（JSON）', { exact: true }).fill('{ invalid json')
  await page.getByRole('button', { name: '保存连接', exact: true }).click()
  if (!await page.getByText('请求头 JSON 格式无效，请检查语法', { exact: true }).isVisible()) throw new Error('Invalid headers JSON was not rejected')
  return { passed: true, savesAuthorizationHeader: true, rejectsInvalidJson: true }
}
