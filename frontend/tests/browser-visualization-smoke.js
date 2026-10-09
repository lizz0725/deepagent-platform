// Run with playwright-cli run-code (see doc/visualization.md).
async (page) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const spec = { type: 'line', title: '示例趋势（测试数据）', xField: 'month', series: [{ field: 'value', name: '示例值' }], data: [{ month: '一月', value: 10 }, { month: '二月', value: 20 }, { month: '三月', value: 15 }], yLabel: '数值', source: '浏览器测试固定数据', timeline: true }
  const conversation = { thread_id: 'visual-test', title: '图表验收', agent_id: 'visual-agent', agent_version: 1, runtime_key: 'test', updated_at: '' }
  let messages = [
    { role: 'agent', content: '流程图\n```mermaid\nflowchart LR\n A[开始] --> B[处理] --> C[结束]\n```' },
    ...['line', 'area', 'bar', 'pie'].map(type => ({ role: 'agent', content: '```chart\n' + JSON.stringify({ ...spec, type, timeline: type === 'line' }) + '\n```' })),
    { role: 'agent', content: '```chart\n' + JSON.stringify({ ...spec, type: 'scatter', xField: 'value', timeline: false }) + '\n```' },
    { role: 'agent', content: '```chart\n{"type":"custom","formatter":"alert(1)"}\n```' },
    { role: 'agent', content: '```mermaid\nflowchart LR\n THIS IS INVALID !!!\n```' },
    { role: 'agent', content: '普通代码\n```python\nprint("hello")\n```\n<script>window.pwned = true</script>' },
    { role: 'agent', content: '工具图表', toolCalls: [{ id: 'chart-tool', name: 'render_ui', status: 'complete', args: '{}', result: JSON.stringify({ ui: { component: 'ChartCard', props: { spec: { ...spec, timeline: false } } } }) }, { id: 'diagram-tool', name: 'render_ui', status: 'complete', args: '{}', result: JSON.stringify({ ui: { component: 'MermaidCard', props: { code: 'sequenceDiagram\n Alice->>Bob: 你好' } } }) }] },
  ]
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const body = path === '/api/me' ? { id: 'test', username: 'tester' } : path === '/api/agents' ? { items: [{ id: 'visual-agent', name: '测试智能体', icon: '✦', description: '', version: 1 }] } : path === '/api/conversations' ? [conversation] : path.endsWith('/messages') ? { conversation, messages } : {}
    await route.fulfill({ json: body })
  })
  await page.reload()
  await page.getByRole('button', { name: /图表验收/ }).click()
  await page.locator('.chart-canvas svg').nth(5).waitFor()
  await page.locator('.mermaid-canvas svg').nth(1).waitFor()
  if (await page.locator('.visualization-fallback').count() !== 2) throw new Error('Invalid blocks did not fall back independently')
  if (await page.locator('code.language-python').textContent() !== 'print("hello")\n') throw new Error('Normal code rendering regressed')
  if (await page.evaluate(() => window.pwned)) throw new Error('Raw HTML executed')
  await page.getByRole('button', { name: '播放变化' }).click()
  await page.waitForFunction(() => document.querySelector('.chart-controls output').textContent === '1/3')
  await page.waitForFunction(() => document.querySelector('.chart-controls output').textContent === '3/3')
  await page.getByRole('slider', { name: '图表时间进度' }).fill('2')
  if (await page.locator('.chart-controls output').textContent() !== '2/3') throw new Error('Timeline slider failed')
  await page.locator('.chart-data summary').first().click()
  if (!await page.locator('.chart-data table').first().isVisible()) throw new Error('Data table unavailable')
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  if (overflow) throw new Error('Mobile horizontal overflow')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.locator('.message-stack').evaluate(el => { el.scrollTop = 0 })
  await page.screenshot({ path: 'output/playwright/chat-visualizations.png' })
  messages = [{ role: 'agent', pending: true, content: '```chart\n{"type":"line"' }, { role: 'agent', pending: true, content: '```mermaid\nflowchart LR\nA--' }]
  await page.getByRole('button', { name: /图表验收/ }).click()
  await page.getByText('图表生成中…', { exact: true }).waitFor()
  await page.getByText('流程图生成中…', { exact: true }).waitFor()
  if (await page.locator('.visualization-fallback').count()) throw new Error('Partial stream rendered prematurely')
  messages = [{ role: 'agent', content: '```chart\n' + JSON.stringify(spec) + '\n```' }, { role: 'agent', content: '```mermaid\nflowchart LR\nA-->B\n```' }]
  await page.getByRole('button', { name: /图表验收/ }).click()
  await page.locator('.chart-canvas svg').waitFor()
  await page.locator('.mermaid-canvas svg').waitFor()
  // Exercise the real HttpAgent subscriber against a delayed SSE response.
  await page.evaluate(({ spec }) => {
    const originalFetch = window.fetch
    window.__visualizationOriginalFetch = originalFetch
    window.fetch = (url, options) => {
      if (String(url).endsWith('/api/agui')) {
        const content = '```chart\n' + JSON.stringify(spec) + '\n```\n```mermaid\nflowchart LR\n流式开始-->流式完成\n```'
        return Promise.resolve(new Response(new ReadableStream({ start(controller) {
          const emit = event => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'))
          emit({ type: 'RUN_STARTED', threadId: 'visual-test', runId: 'stream-test' })
          emit({ type: 'TEXT_MESSAGE_START', messageId: 'stream-message', role: 'assistant' })
          emit({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'stream-message', delta: content.slice(0, 30) })
          setTimeout(() => {
            emit({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'stream-message', delta: content.slice(30) })
            emit({ type: 'TEXT_MESSAGE_END', messageId: 'stream-message' })
            emit({ type: 'RUN_FINISHED', threadId: 'visual-test', runId: 'stream-test' })
            controller.close()
          }, 1500)
        } }), { headers: { 'Content-Type': 'text/event-stream' } }))
      }
      return originalFetch(url, options)
    }
  }, { spec })
  await page.getByRole('textbox', { name: '告诉智能体你想完成什么…' }).fill('请画流式图表')
  await page.getByRole('textbox', { name: '告诉智能体你想完成什么…' }).press('Enter')
  await page.getByText('图表生成中…', { exact: true }).waitFor()
  await page.locator('.chart-canvas svg').nth(1).waitFor()
  await page.locator('.mermaid-canvas svg').nth(1).waitFor()
  if (await page.getByText('图表生成中…', { exact: true }).count()) throw new Error('Stream did not finalize')
  await page.evaluate(() => { window.fetch = window.__visualizationOriginalFetch; delete window.__visualizationOriginalFetch })
  if (errors.length) throw new Error(errors.join('\n'))
  return { charts: 6, diagrams: 2, malformedBlocks: 2, playback: 'passed', dataTable: 'passed', mobile: 'passed', streamingAndReplay: 'passed', pageErrors: errors }
}
