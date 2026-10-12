async (page) => {
  page.setDefaultTimeout(15000)
  const conversations = ['A', 'B', 'C'].map((id, index) => ({ thread_id: id, title: `历史会话${id}`, agent_id: 'test-agent', agent_version: index + 1 }))
  const chart = '```chart\n' + JSON.stringify({ type: 'bar', title: '历史图表', xField: 'name', series: [{ field: 'value' }], data: [{ name: 'A', value: 10 }] }) + '\n```'
  const payload = id => ({ conversation: conversations.find(item => item.thread_id === id), messages: [{ role: 'user', content: `问题${id}` }, { role: 'agent', content: `会话内容${id}\n\n${chart}\n\n` + '历史段落\n\n'.repeat(40) + `末尾${id}` }] })
  const pending = new Map()
  let initial = true
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const id = path.match(/\/conversations\/([ABC])\/messages$/)?.[1]
    if (id) {
      if (initial && id === 'A') { initial = false; await route.fulfill({ json: payload(id) }) }
      else pending.set(id, route)
      return
    }
    const json = path === '/api/me' ? { id: 'test', username: 'tester' } : path === '/api/agents' ? { items: [{ id: 'test-agent', name: '测试智能体', version: 1 }] } : path === '/api/conversations' ? conversations : {}
    await route.fulfill({ json })
  })
  const click = async id => {
    await page.getByRole('button', { name: new RegExp(`历史会话${id}`) }).click()
    const deadline = Date.now() + 10000
    while (!pending.has(id) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
    if (!pending.has(id)) throw new Error(`History request ${id} did not start`)
  }
  const release = async id => { const route = pending.get(id); pending.delete(id); await route.fulfill({ json: payload(id) }) }
  await page.reload()
  await page.getByRole('button', { name: /历史会话A/ }).click()
  await page.getByText('末尾A', { exact: true }).waitFor()
  await page.locator('.chart-canvas svg').waitFor()
  await page.evaluate(() => { window.originalHistoryChart = document.querySelector('.chart-canvas svg') })
  await click('B')
  if (!await page.evaluate(() => window.originalHistoryChart.isConnected)) throw new Error('Old history chart remounted before new messages arrived')
  if (!await page.locator('.composer textarea').isDisabled()) throw new Error('Composer can submit during history load')
  await release('B')
  await page.getByText('末尾B', { exact: true }).waitFor()
  await page.waitForFunction(() => { const el = document.querySelector('.message-stack'); return el.scrollHeight - el.clientHeight - el.scrollTop < 3 })
  await click('A')
  await click('C')
  await release('C')
  await page.getByText('末尾C', { exact: true }).waitFor()
  await release('A')
  await page.waitForFunction(() => !document.querySelector('.history-loading'))
  if (!await page.getByText('末尾C', { exact: true }).isVisible()) throw new Error('Stale history response overwrote latest selection')
  await click('B')
  const failed = pending.get('B'); pending.delete('B')
  await failed.fulfill({ status: 500, json: { detail: '历史读取测试失败' } })
  await page.getByRole('status').filter({ hasText: '历史读取测试失败' }).waitFor()
  if (!await page.getByText('末尾C', { exact: true }).isVisible()) throw new Error('Failed request discarded current history')
  await click('A')
  await page.getByRole('button', { name: '新建聊天', exact: true }).click()
  await release('A')
  await page.getByRole('heading', { name: '选择一个智能体开始', exact: true }).waitFor()
  if (await page.locator('.message').count()) throw new Error('Late response replaced new chat')
  return { passed: true, checks: ['old chart retained while loading', 'composer blocked during load', 'new history follows bottom', 'latest selection wins out-of-order requests', 'failed load retains current chat', 'new chat invalidates pending history'] }
}
