async (page) => {
  page.setDefaultTimeout(20000)
  const conversations = [
    { thread_id: 'session-a', title: '后台回答 A', agent_id: 'test-agent', agent_version: 1 },
    { thread_id: 'session-b', title: '当前会话 B', agent_id: 'test-agent', agent_version: 1 },
  ]
  const agent = { id: 'test-agent', name: '测试智能体', icon: '✦', version: 1 }
  let conversationHits = 0

  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/conversations') conversationHits += 1
    const json = path === '/api/me'
      ? { id: 'tester', username: 'tester' }
      : path === '/api/agents'
        ? { items: [agent] }
        : path === '/api/conversations'
          ? conversations
          : path.endsWith('/messages')
            ? { conversation: conversations.find(item => path.includes(item.thread_id)), messages: [] }
            : {}
    await route.fulfill({ json })
  })

  await page.reload()
  await page.evaluate(() => {
    const originalFetch = window.fetch
    const encoder = new TextEncoder()
    window.sessionSwitchRequests = []
    window.sessionSwitchStreams = {}
    window.sessionSwitchAborts = []
    window.fetch = (url, options = {}) => {
      if (!String(url).endsWith('/api/agui')) return originalFetch(url, options)
      const body = JSON.parse(options.body || '{}')
      const threadId = body.threadId
      window.sessionSwitchRequests.push(body)
      const requestIndex = window.sessionSwitchRequests.length - 1
      options.signal?.addEventListener('abort', () => {
        window.sessionSwitchAborts.push({ threadId, requestIndex })
      })
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          window.sessionSwitchStreams[threadId] = { controller, requestIndex }
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'RUN_STARTED', threadId, runId: `run-${requestIndex}` })}\n\n`))
        },
        cancel() {
          window.sessionSwitchAborts.push({ threadId, requestIndex, cancelled: true })
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }))
    }
  })

  const emit = async (threadId, event) => page.evaluate(({ threadId, event }) => {
    const stream = window.sessionSwitchStreams[threadId]
    if (!stream) throw new Error(`Missing stream for ${threadId}`)
    stream.controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`))
  }, { threadId, event })
  const emitText = async (threadId, messageId, delta) => {
    await emit(threadId, { type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' })
    await emit(threadId, { type: 'TEXT_MESSAGE_CONTENT', messageId, delta })
  }
  const finish = async (threadId, messageId) => page.evaluate(({ threadId, messageId }) => {
    const stream = window.sessionSwitchStreams[threadId]
    stream.controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type: 'TEXT_MESSAGE_END', messageId })}\n\n`))
    stream.controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type: 'RUN_FINISHED', threadId, runId: `done-${threadId}` })}\n\n`))
    stream.controller.close()
  }, { threadId, messageId })
  const send = async text => {
    await page.locator('.composer textarea').fill(text)
    await page.locator('.composer textarea').press('Enter')
  }
  const visibleText = async text => page.getByText(text, { exact: false }).waitFor()
  const visibleBusy = async () => page.locator('.send-button.stop-button').waitFor()
  const visibleIdle = async () => page.locator('.send-button:not(.stop-button)').waitFor()

  await page.getByRole('button', { name: /后台回答 A/ }).click()
  await send('A 开始回答')
  await page.waitForFunction(() => window.sessionSwitchRequests?.length === 1)
  await emitText('session-a', 'a-message', 'A 第一段内容')
  await visibleText('A 第一段内容')
  await visibleBusy()

  await page.getByRole('button', { name: /当前会话 B/ }).click()
  await visibleIdle()
  await emit('session-a', { type: 'TEXT_MESSAGE_CONTENT', messageId: 'a-message', delta: '，A 后台追加' })
  await page.waitForTimeout(200)
  if (await page.getByText('A 后台追加', { exact: false }).count() !== 0) throw new Error('Background tokens from session A leaked into visible session B')

  await send('B 也开始回答')
  await page.waitForFunction(() => window.sessionSwitchRequests?.length === 2)
  await emitText('session-b', 'b-message', 'B 当前内容')
  await visibleText('B 当前内容')
  await visibleBusy()

  await page.getByRole('button', { name: /后台回答 A/ }).click()
  await visibleText('A 第一段内容，A 后台追加')
  await visibleBusy()
  const requestCountAfterRunningRestore = await page.evaluate(() => window.sessionSwitchRequests.length)
  if (requestCountAfterRunningRestore !== 2) throw new Error(`Restoring running session A started a duplicate AG-UI request: ${requestCountAfterRunningRestore}`)

  await page.getByRole('button', { name: /新建聊天/ }).click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /后台回答 A/ }).click()
  await visibleText('A 第一段内容，A 后台追加')
  await emit('session-a', { type: 'TEXT_MESSAGE_CONTENT', messageId: 'a-message', delta: '，A 从新建聊天后继续' })
  await visibleText('A 从新建聊天后继续')
  await visibleBusy()

  await page.getByRole('button', { name: /当前会话 B/ }).click()
  await visibleText('B 当前内容')
  await visibleBusy()

  await finish('session-a', 'a-message')
  await page.waitForTimeout(250)
  await visibleBusy()
  if (await page.getByText('A 从新建聊天后继续', { exact: false }).count() !== 0) throw new Error('Finished background session A changed session B view')

  await page.getByRole('button', { name: /后台回答 A/ }).click()
  await visibleText('A 第一段内容，A 后台追加，A 从新建聊天后继续')
  await visibleIdle()
  const requestCountAfterRestore = await page.evaluate(() => window.sessionSwitchRequests.length)
  if (requestCountAfterRestore !== 2) throw new Error(`Restoring completed session A started a duplicate AG-UI request: ${requestCountAfterRestore}`)

  await page.getByRole('button', { name: /当前会话 B/ }).click()
  await visibleText('B 当前内容')
  await visibleBusy()
  await page.locator('.send-button.stop-button').click()
  await visibleIdle()
  const aborts = await page.evaluate(() => window.sessionSwitchAborts)
  if (!aborts.some(abort => abort.threadId === 'session-b')) throw new Error(`Stopping visible session B did not abort B: ${JSON.stringify(aborts)}`)
  if (aborts.some(abort => abort.threadId === 'session-a')) throw new Error(`Stopping session B aborted session A: ${JSON.stringify(aborts)}`)

  await page.getByRole('button', { name: /后台回答 A/ }).click()
  await visibleText('A 第一段内容，A 后台追加')
  const finalRequestCount = await page.evaluate(() => window.sessionSwitchRequests.length)
  if (finalRequestCount !== 2) throw new Error(`Switching back after stop started duplicate requests: ${finalRequestCount}`)

  return {
    passed: true,
    aguiRequests: finalRequestCount,
    conversationListRefreshes: conversationHits,
    checks: [
      'switching away keeps the original stream alive',
      'background tokens stay bound to their source session',
      'returning to a running session reuses cached state',
      'opening a new chat does not abort another session',
      'returning to a completed session reuses cached state',
      'stopping the visible session does not abort another session',
    ],
  }
}
