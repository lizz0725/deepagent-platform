async (page) => {
  page.setDefaultTimeout(20000)
  const conversation = { thread_id: 'stream-regression', title: '流式回归验证', agent_id: 'test-agent', agent_version: 1 }
  const saved = []
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = path === '/api/me' ? { id: 'test', username: 'tester' } : path === '/api/agents' ? { items: [{ id: 'test-agent', name: '测试智能体', version: 1 }] } : path === '/api/conversations' ? [conversation] : path.endsWith('/messages') ? { conversation, messages: saved } : {}
    await route.fulfill({ json })
  })
  await page.reload()
  await page.getByRole('button', { name: /流式回归验证/ }).click()
  await page.evaluate(() => {
    const originalFetch = window.fetch
    window.fetch = (url, options) => String(url).endsWith('/api/agui') ? Promise.resolve(new Response(new ReadableStream({ start(controller) {
      window.emitChatEvent = event => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'))
      window.endChatStream = () => controller.close()
      window.emitChatEvent({ type: 'RUN_STARTED', threadId: 'stream-regression', runId: 'test-run' })
    } }), { headers: { 'Content-Type': 'text/event-stream' } })) : originalFetch(url, options)
  })
  const spec = { type: 'line', title: '趋势', xField: 'month', series: [{ field: 'value' }], data: [{ month: '一月', value: 10 }, { month: '二月', value: 20 }] }
  const charts = ['line', 'area', 'bar', 'pie', 'scatter'].map((type, index) => '```chart\n' + JSON.stringify({ ...spec, type, title: `图表${index}`, ...(type === 'scatter' ? { data: [{ month: 1, value: 10 }, { month: 2, value: 20 }] } : {}) }) + '\n```\n\n')
  const diagrams = Array.from({ length: 6 }, (_, i) => '```mermaid\nflowchart LR\n A[开始' + i + '] --> B[结束' + i + ']\n```\n\n')
  const full = [...charts, ...diagrams].join('') + '十一张图全部完成'
  const send = async text => {
    await page.locator('.composer textarea').fill(text)
    await page.locator('.composer textarea').press('Enter')
    await page.waitForFunction(() => typeof window.emitChatEvent === 'function')
  }
  const emit = async events => page.evaluate(events => { for (const event of events) window.emitChatEvent(event) }, events)
  const waitCounts = async (charts, diagrams) => page.waitForFunction(({ charts, diagrams }) => document.querySelectorAll('.chart-canvas svg').length === charts && document.querySelectorAll('.mermaid-canvas svg').length === diagrams, { charts, diagrams })
  await page.evaluate(() => window.testStage = 'single-start')
  await send('单条消息包含十一张图')
  await emit([{ type: 'TEXT_MESSAGE_START', messageId: 'single', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'single', delta: full }])
  await waitCounts(5, 6)
  await page.waitForFunction(() => { const el = document.querySelector('.message-stack'); return el.scrollHeight - el.clientHeight - el.scrollTop < 3 })
  await emit([{ type: 'TEXT_MESSAGE_END', messageId: 'single' }, { type: 'RUN_FINISHED', threadId: 'stream-regression', runId: 'test-run' }])
  await page.evaluate(() => window.endChatStream())
  await page.locator('.send-button:not(.stop-button)').waitFor()
  await waitCounts(5, 6)
  await page.waitForFunction(() => { const el = document.querySelector('.message-stack'); return el.scrollHeight - el.clientHeight - el.scrollTop < 3 })
  await page.locator('.message-stack').evaluate(el => { el.scrollTop = 0 })
  await page.waitForFunction(() => document.querySelector('.message-stack').scrollTop === 0)
  await page.evaluate(() => { delete window.emitChatEvent })
  await page.evaluate(() => window.testStage = 'multi-start')
  await send('多个文本消息都要保留')
  await emit([{ type: 'TEXT_MESSAGE_START', messageId: 'part-one', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'part-one', delta: charts[0] }, { type: 'TEXT_MESSAGE_END', messageId: 'part-one' }])
  await page.evaluate(() => window.testStage = 'multi-first-count')
  await waitCounts(6, 6)
  await page.evaluate(() => window.testStage = 'multi-first-scroll')
  await page.waitForFunction(() => { const el = document.querySelector('.message-stack'); return el.scrollHeight - el.clientHeight - el.scrollTop < 3 })
  await page.locator('.message-stack').evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
  await emit([{ type: 'TEXT_MESSAGE_START', messageId: 'part-two', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'part-two', delta: charts[2] }, { type: 'TEXT_MESSAGE_END', messageId: 'part-two' }])
  await page.evaluate(() => window.testStage = 'multi-second-count')
  await waitCounts(7, 6)
  if (await page.locator('.message-stack').evaluate(el => el.scrollTop) > 3) throw new Error('Manual upward scroll was overridden')
  await page.locator('.message-stack').evaluate(el => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')) })
  await page.evaluate(() => window.testStage = 'resume-follow')
  await emit([{ type: 'TEXT_MESSAGE_START', messageId: 'part-three', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'part-three', delta: '追加说明。'.repeat(300) }])
  await page.waitForFunction(() => { const el = document.querySelector('.message-stack'); return el.textContent.includes('追加说明') && el.scrollHeight - el.clientHeight - el.scrollTop < 3 })
  await emit([{ type: 'TEXT_MESSAGE_END', messageId: 'part-three' }, { type: 'RUN_FINISHED', threadId: 'stream-regression', runId: 'test-run' }])
  await page.evaluate(() => window.endChatStream())
  await page.locator('.send-button:not(.stop-button)').waitFor()
  await waitCounts(7, 6)
  await page.evaluate(() => window.testStage = 'replay')
  // Replay must retain the same charts, independently of streaming state.
  saved.push({ role: 'user', content: '单条消息包含十一张图' }, { role: 'agent', content: full }, { role: 'user', content: '多个文本消息都要保留' }, { role: 'agent', content: charts[0] + charts[2] })
  await page.getByRole('button', { name: /流式回归验证/ }).click()
  await waitCounts(7, 6)
  return { passed: true, singleMessageCharts: 11, retainedTextMessages: 3, autoScroll: 'passed', manualScrollPauseAndResume: 'passed', replay: 'passed' }
}
