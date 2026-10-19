async (page) => {
  page.setDefaultTimeout(15000)
  const errors = [], writes = []
  page.on('pageerror', error => errors.push(error.message))
  const groups = [
    { id: 'g1', name: '基础能力组', description: '基础 Skill 和 MCP 能力', enabled: true, group_type: 'capability', user_ids: ['u1'], role_ids: ['r1'], department_ids: ['d1'], skill_ids: [], mcp_tools: [], agent_ids: [] },
    { id: 'g2', name: '智能体访问组', description: '', enabled: true, group_type: 'agent_access', user_ids: [], role_ids: [], department_ids: [], skill_ids: [], mcp_tools: [], agent_ids: [] },
  ]
  const user = { id: 'u1', username: '测试用户', department_id: 'd1', department_name: '研发部', department_enabled: true, roles: [{ id: 'r1', name: '开发者', enabled: true }] }
  const data = { items: groups, users: [user], roles: [{ id: 'r1', name: '开发者', enabled: true, group_ids: ['g1'] }], departments: [{ id: 'd1', name: '研发部', enabled: true, group_ids: ['g1'] }], skills: [], mcps: [], agents: [] }
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname
    if (request.method() === 'PUT') {
      const payload = request.postDataJSON()
      writes.push({ path, payload })
      if (path.endsWith('/permission-groups')) {
        const kind = path.split('/')[3], key = { users: 'user_ids', roles: 'role_ids', departments: 'department_ids' }[kind]
        const id = path.split('/')[4]
        for (const group of groups) group[key] = payload.group_ids.includes(group.id) ? [...new Set([...group[key], id])] : group[key].filter(item => item !== id)
      }
      return route.fulfill({ json: {} })
    }
    const json = path === '/api/admin/permission-groups' ? data : path === '/api/admin/users' ? { items: [user] } : { items: [] }
    await route.fulfill({ json })
  })
  const assert = (condition, message) => { if (!condition) throw new Error(message) }
  const origin = new URL(page.url()).origin
  await page.goto(origin + '/admin')
  await page.getByRole('menuitem', { name: '权限管理', exact: true }).click()
  await page.getByRole('menuitem', { name: '权限组', exact: true }).click()
  await page.getByRole('button', { name: '配置资源' }).first().click()
  await page.getByRole('heading', { name: '编辑权限组', exact: true }).waitFor()
  assert(await page.getByText('分配对象', { exact: true }).count() === 0, 'Resource editor still contains assignees')
  await page.getByRole('button', { name: '保存权限组', exact: true }).click()
  await page.getByRole('button', { name: '配置资源' }).first().waitFor()
  const resourceWrite = writes.find(write => write.path === '/api/admin/permission-groups/g1')
  assert(resourceWrite && !['user_ids', 'role_ids', 'department_ids'].some(key => key in resourceWrite.payload), 'Resource save must omit memberships')
  await page.getByRole('button', { name: '查看授权', exact: true }).first().click()
  await page.getByRole('heading', { name: '授权分配', exact: true }).waitFor()
  await page.getByRole('button', { name: '编辑授权', exact: true }).click()
  const drawer = page.locator('.authorization-drawer')
  await drawer.getByText('部门：研发部；角色：开发者', { exact: true }).waitFor()
  await drawer.getByRole('checkbox', { name: /基础能力组/ }).uncheck()
  await drawer.getByText('此组同时拥有直接授权；移除直接授权后仍会通过上述来源生效。').waitFor({ state: 'hidden' })
  await drawer.getByRole('button', { name: '保存授权' }).click()
  await page.getByRole('button', { name: '编辑授权', exact: true }).waitFor()
  assert(writes.some(write => write.path === '/api/admin/users/u1/permission-groups' && write.payload.group_ids.length === 0), 'User direct grants were not removed')
  assert(await page.getByText('部门：研发部；角色：开发者', { exact: true }).count() > 0, 'Inheritance must remain after direct removal')
  for (const [label, kind, id] of [['角色', 'roles', 'r1'], ['部门', 'departments', 'd1']]) {
    await page.getByRole('tab', { name: `${label}（1）`, exact: true }).click()
    await page.getByRole('button', { name: '编辑授权', exact: true }).click()
    await drawer.getByRole('checkbox', { name: /智能体访问组/ }).check()
    await drawer.getByRole('button', { name: '保存授权' }).click()
    await page.getByRole('button', { name: '编辑授权', exact: true }).waitFor()
    assert(writes.some(write => write.path === `/api/admin/${kind}/${id}/permission-groups` && write.payload.group_ids.includes('g2')), `${label} save did not use dedicated endpoint`)
  }
  await page.getByRole('tab', { name: '用户（1）', exact: true }).click()
  await page.screenshot({ path: '/Users/ray/dev/projects/deepagent-demo/output/authorization-page.png', fullPage: true })
  await page.getByRole('button', { name: '编辑授权', exact: true }).click()
  await page.screenshot({ path: '/Users/ray/dev/projects/deepagent-demo/output/authorization-drawer.png', fullPage: true })
  assert(errors.length === 0, errors.join('; '))
  return { passed: true, writes: writes.map(write => write.path), checks: ['resource saves preserve assignments', 'user inherited permissions remain', 'role and department dedicated saves', 'group filter navigation', 'no browser errors'] }
}
