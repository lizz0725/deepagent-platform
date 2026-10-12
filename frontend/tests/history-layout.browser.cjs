async (page) => {
  page.setDefaultTimeout(15000)
  const conversation = { thread_id: 'layout-test', title: '历史布局测试', agent_id: 'test-agent', agent_version: 1 }
  const diagrams = Array.from({ length: 5 }, (_, index) => '```mermaid\nflowchart TD\n' + Array.from({ length: 6 + index }, (_, row) => ` A${row}[流程节点${row}] --> A${row + 1}[流程节点${row + 1}]`).join('\n') + '\n```\n\n').join('')
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = path === '/api/me' ? { id: 'test', username: 'tester' } : path === '/api/agents' ? { items: [{ id: 'test-agent', name: '测试智能体', version: 1 }] } : path === '/api/conversations' ? [conversation] : path.endsWith('/messages') ? { conversation, messages: [{ role: 'user', content: '多流程图历史' }, { role: 'agent', content: diagrams + '历史消息末尾' }] } : {}
    await route.fulfill({ json })
  })
  await page.reload()
  await page.evaluate(() => {
    window.historyFrames = []
    window.historySampling = true
    const sample = () => {
      const viewport = document.querySelector('.message-stack')
      if (viewport) window.historyFrames.push({ height: viewport.scrollHeight, top: viewport.scrollTop, gap: viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop, diagrams: document.querySelectorAll('.mermaid-canvas svg').length })
      if (window.historySampling) requestAnimationFrame(() => setTimeout(sample, 0))
    }
    requestAnimationFrame(() => setTimeout(sample, 0))
  })
  await page.getByRole('button', { name: /历史布局测试/ }).click()
  await page.waitForFunction(() => document.querySelectorAll('.mermaid-canvas svg').length === 5)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const frames = await page.evaluate(() => { window.historySampling = false; return window.historyFrames })
  const changes = frames.filter((frame, index) => index === 0 || frame.height !== frames[index - 1].height || frame.gap !== frames[index - 1].gap || frame.diagrams !== frames[index - 1].diagrams)
  const maxGap = Math.max(...frames.map(frame => frame.gap))
  if (frames.at(-1).gap > 3) throw new Error('History did not settle at bottom')
  if (maxGap > 3) throw new Error(`Async diagrams exposed a ${maxGap}px scroll jump: ${JSON.stringify(changes)}`)
  return { passed: true, maxVisibleBottomGap: maxGap, layoutChanges: changes }
}
