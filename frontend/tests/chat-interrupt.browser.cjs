async (page) => {
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  const conversation = { thread_id: 'interrupt-regression', title: '中断选项回归', agent_id: 'test-agent', agent_version: 1 }
  const agent = { id: 'test-agent', name: '测试智能体', icon: '✦', description: '中断测试', status: 'published', version: 1 }

  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = path === '/api/me' ? { id: 'tester', username: 'tester' }
      : path === '/api/agents' ? { items: [agent] }
      : path === '/api/conversations' ? [conversation]
      : path.endsWith('/messages') ? { conversation, messages: [] }
      : {}
    await route.fulfill({ json })
  })

  await page.goto(new URL(page.url()).origin + new URL(page.url()).pathname)
  await page.getByRole('button', { name: /中断选项回归/ }).click()
  await page.evaluate(() => {
    const originalFetch = window.fetch
    const encoder = new TextEncoder()
    window.interruptRequests = []
    window.interruptControllers = []
    window.fetch = (url, options) => {
      if (!String(url).endsWith('/api/agui')) return originalFetch(url, options)
      const body = JSON.parse(options?.body || '{}')
      window.interruptRequests.push(body)
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          window.interruptControllers.push(controller)
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'RUN_STARTED', threadId: body.threadId || 'interrupt-regression', runId: body.runId || `run-${window.interruptControllers.length}` })}\n\n`))
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }))
    }
  })

  const emit = async (event, requestIndex) => page.evaluate(({ event, requestIndex }) => {
    const controller = window.interruptControllers[requestIndex]
    if (!controller) throw new Error(`Missing AG-UI stream controller ${requestIndex}`)
    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`))
  }, { event, requestIndex })
  const emitMany = async (events, requestIndex) => {
    for (const event of events) await emit(event, requestIndex)
  }
  const close = async (requestIndex) => page.evaluate((requestIndex) => window.interruptControllers[requestIndex].close(), requestIndex)
  const send = async (text, requestCount) => {
    await page.locator('.composer textarea').fill(text)
    await page.locator('.composer textarea').press('Enter')
    await page.waitForFunction(count => window.interruptControllers?.length === count, requestCount)
  }
  const waitIdle = async () => page.locator('.send-button:not(.stop-button)').waitFor()
  const lastRequest = async () => page.evaluate(() => window.interruptRequests.at(-1))
  const assert = (condition, message) => { if (!condition) throw new Error(message) }

  await send('触发单选问题', 1)
  await emit({
    type: 'RUN_FINISHED',
    threadId: 'interrupt-regression',
    runId: 'question-single',
    outcome: {
      type: 'interrupt',
      interrupts: [{
        id: 'question-single-id',
        reason: 'langgraph:interrupt',
        metadata: {
          langgraph: {
            raw: {
              type: 'question',
              question: '接下来怎么走',
              options: [
                { label: '趋势分析', value: 'trend', description: '分析时间变化' },
                { label: '数据对比', value: 'compare' },
              ],
              allow_custom: true,
              multiple: false,
            },
          },
        },
      }],
    },
  }, 0)
  await close(0)
  await page.getByText('接下来怎么走', { exact: true }).waitFor()
  assert(await page.getByRole('radio', { name: /趋势分析/ }).count() === 1, 'Question interrupt did not render radio options')
  assert(await page.getByRole('button', { name: '批准', exact: true }).count() === 0, 'Question interrupt rendered approval actions')
  await page.getByRole('radio', { name: /数据对比/ }).check()
  await page.getByRole('button', { name: '提交回答', exact: true }).click()
  await page.waitForFunction(() => window.interruptRequests.length === 2)
  let request = await lastRequest()
  assert(request.resume?.[0]?.interruptId === 'question-single-id', 'Single-choice resume used the wrong interrupt id')
  assert(request.resume?.[0]?.payload?.selected === 'compare', 'Single-choice resume did not send the selected option value')
  await emit({ type: 'RUN_FINISHED', threadId: 'interrupt-regression', runId: 'question-single-resume', outcome: { type: 'success' } }, 1)
  await close(1)
  await waitIdle()

  await send('触发多选问题', 3)
  await emit({
    type: 'RUN_FINISHED',
    threadId: 'interrupt-regression',
    runId: 'question-multi',
    outcome: {
      type: 'interrupt',
      interrupts: [{
        id: 'question-multi-id',
        reason: 'langgraph:interrupt',
        metadata: {
          langgraph: {
            raw: {
              type: 'question',
              question: '选择输出内容',
              options: [
                { label: '摘要', value: 'summary' },
                { label: '图表', value: 'chart' },
              ],
              allow_custom: true,
              multiple: true,
            },
          },
        },
      }],
    },
  }, 2)
  await close(2)
  await page.getByText('选择输出内容', { exact: true }).waitFor()
  await page.getByRole('checkbox', { name: /摘要/ }).check()
  await page.getByRole('checkbox', { name: /图表/ }).check()
  await page.screenshot({ path: '/Users/ray/dev/projects/deepagent-demo/output/question-options.png', fullPage: true })
  await page.getByRole('button', { name: '提交回答', exact: true }).click()
  await page.waitForFunction(() => window.interruptRequests.length === 4)
  request = await lastRequest()
  assert(JSON.stringify(request.resume?.[0]?.payload?.selected) === JSON.stringify(['summary', 'chart']), 'Multiple-choice resume did not send the selected option array')
  await emit({ type: 'RUN_FINISHED', threadId: 'interrupt-regression', runId: 'question-multi-resume', outcome: { type: 'success' } }, 3)
  await close(3)
  await waitIdle()

  await send('触发自定义问题', 5)
  await emit({
    type: 'RUN_FINISHED',
    threadId: 'interrupt-regression',
    runId: 'question-custom',
    outcome: {
      type: 'interrupt',
      interrupts: [{
        id: 'question-custom-id',
        reason: 'langgraph:interrupt',
        metadata: { langgraph: { raw: { type: 'question', question: '补充说明', options: [{ label: '默认', value: 'default' }], allow_custom: true, multiple: false } } },
      }],
    },
  }, 4)
  await close(4)
  await page.getByLabel('自定义回答', { exact: true }).fill('我想先看风险')
  await page.getByRole('button', { name: '提交回答', exact: true }).click()
  await page.waitForFunction(() => window.interruptRequests.length === 6)
  request = await lastRequest()
  assert(request.resume?.[0]?.payload?.custom === '我想先看风险', 'Custom answer resume did not send the custom text')
  assert(request.resume?.[0]?.payload?.selected === '', 'Custom single-choice resume should clear selected')
  await emit({ type: 'RUN_FINISHED', threadId: 'interrupt-regression', runId: 'question-custom-resume', outcome: { type: 'success' } }, 5)
  await close(5)
  await waitIdle()

  await send('触发工具审批', 7)
  await emitMany([
    { type: 'TOOL_CALL_START', toolCallId: 'approval-tool', toolCallName: 'delete_file' },
    { type: 'TOOL_CALL_ARGS', toolCallId: 'approval-tool', delta: '{"file_path":"x.md"}' },
    { type: 'TOOL_CALL_END', toolCallId: 'approval-tool' },
  ], 6)
  await emit({
    type: 'RUN_FINISHED',
    threadId: 'interrupt-regression',
    runId: 'approval',
    outcome: {
      type: 'interrupt',
      interrupts: [{
        id: 'approval-id',
        reason: 'langgraph:interrupt',
        metadata: { langgraph: { raw: { action_requests: [{ name: 'delete_file', args: { path: 'x.md' } }] } } },
      }],
    },
  }, 6)
  await close(6)
  await page.getByText('需要你审核', { exact: true }).waitFor()
  const approvalCard = page.locator('.interrupt-action-required')
  assert(await approvalCard.isVisible(), 'Pending approval should be visible outside the collapsible process record')
  assert(await page.locator('.message.agent').last().locator('.tool-call-row').count() === 1, 'A tool call should render once inside the process record')
  await page.locator('.message-process > .ant-collapse-item > .ant-collapse-header').last().click()
  assert(await approvalCard.isVisible(), 'Collapsing process details hid the pending approval request')
  assert(await page.getByRole('button', { name: '拒绝', exact: true }).count() === 1, 'Approval interrupt did not render reject action')
  assert(await page.getByRole('button', { name: '批准', exact: true }).count() === 1, 'Approval interrupt did not render approve action')
  await page.getByRole('button', { name: '批准', exact: true }).click()
  await page.waitForFunction(() => window.interruptRequests.length === 8)
  request = await lastRequest()
  assert(request.resume?.[0]?.interruptId === 'approval-id', 'Approval resume used the wrong interrupt id')
  assert(request.resume?.[0]?.payload?.decisions?.[0]?.type === 'approve', 'Approval resume changed the decisions protocol')
  await emit({ type: 'RUN_FINISHED', threadId: 'interrupt-regression', runId: 'approval-resume', outcome: { type: 'success' } }, 7)
  await close(7)
  await waitIdle()
  await page.locator('.message-process > .ant-collapse-item > .ant-collapse-header').last().click()
  const resolvedApproval = page.locator('.interrupt-record').last()
  assert(await resolvedApproval.isVisible(), 'Resolved approval should remain visible in the process record')
  assert(await resolvedApproval.getByText('人工审核', { exact: true }).isVisible(), 'Resolved approval should have a compact title')
  const approvalStyles = await resolvedApproval.evaluate(el => ({
    height: el.getBoundingClientRect().height,
    background: getComputedStyle(el).backgroundColor,
    border: getComputedStyle(el).borderTopColor,
  }))
  assert(approvalStyles.height <= 42, 'Resolved approval should fit a compact single-line status row')
  assert(approvalStyles.background !== 'rgb(255, 253, 250)', 'Resolved approval should not use the old warm tinted background')
  assert(approvalStyles.border !== 'rgb(234, 219, 189)', 'Resolved approval should use the neutral chat border color')

  const assistantAvatarsBeforeTimeline = await page.locator('.message.agent').count()
  await send('触发时间线问题', 9)
  await emitMany([
    { type: 'TEXT_MESSAGE_START', messageId: 'timeline-before-question', role: 'assistant' },
    { type: 'TEXT_MESSAGE_CONTENT', messageId: 'timeline-before-question', delta: '行，给你几盘菜，你挑：' },
    { type: 'TEXT_MESSAGE_END', messageId: 'timeline-before-question' },
    {
      type: 'RUN_FINISHED',
      threadId: 'interrupt-regression',
      runId: 'timeline-question-one',
      outcome: {
        type: 'interrupt',
        interrupts: [{
          id: 'timeline-question-one-id',
          reason: 'langgraph:interrupt',
          metadata: {
            langgraph: {
              raw: {
                type: 'question',
                question: '想聊哪一类？',
                options: [
                  { label: '历史渲染', value: 'history-render' },
                  { label: '继续分析', value: 'continue-analysis' },
                ],
                allow_custom: true,
                multiple: false,
              },
            },
          },
        }],
      },
    },
  ], 8)
  await close(8)
  await page.getByText('想聊哪一类？', { exact: true }).waitFor()
  await page.getByRole('radio', { name: /继续分析/ }).check()
  await page.getByRole('button', { name: '提交回答', exact: true }).click()
  await page.waitForFunction(() => window.interruptRequests.length === 10)
  request = await lastRequest()
  assert(request.resume?.[0]?.interruptId === 'timeline-question-one-id', 'Timeline first resume used the wrong interrupt id')
  assert(request.resume?.[0]?.payload?.selected === 'continue-analysis', 'Timeline first resume did not send the selected value')
  await emitMany([
    { type: 'TOOL_CALL_START', toolCallId: 'timeline-tool-ls', toolCallName: 'ls' },
    { type: 'TOOL_CALL_ARGS', toolCallId: 'timeline-tool-ls', delta: '{"path":"."}' },
    { type: 'TOOL_CALL_END', toolCallId: 'timeline-tool-ls' },
    { type: 'TOOL_CALL_RESULT', messageId: 'timeline-tool-ls-result', toolCallId: 'timeline-tool-ls', content: 'frontend\nbackend\n' },
    { type: 'TOOL_CALL_START', toolCallId: 'timeline-tool-glob', toolCallName: 'glob' },
    { type: 'TOOL_CALL_ARGS', toolCallId: 'timeline-tool-glob', delta: '{"pattern":"**/*.py"}' },
    { type: 'TOOL_CALL_END', toolCallId: 'timeline-tool-glob' },
    { type: 'TOOL_CALL_RESULT', messageId: 'timeline-tool-glob-result', toolCallId: 'timeline-tool-glob', content: 'backend/app.py\nbackend/tools.py\n' },
    { type: 'TOOL_CALL_START', toolCallId: 'timeline-tool-read', toolCallName: 'read_file' },
    { type: 'TOOL_CALL_ARGS', toolCallId: 'timeline-tool-read', delta: '{"file_path":"/doc/example.md"}' },
    { type: 'TOOL_CALL_END', toolCallId: 'timeline-tool-read' },
    { type: 'TOOL_CALL_RESULT', messageId: 'timeline-tool-read-result', toolCallId: 'timeline-tool-read', content: '第一行内容\n第二行内容' },
    { type: 'TOOL_CALL_START', toolCallId: 'timeline-tool-write', toolCallName: 'write_file' },
    { type: 'TOOL_CALL_ARGS', toolCallId: 'timeline-tool-write', delta: '{"file_path":"/doc/output.md","new_string":"写入后的内容"}' },
    { type: 'TOOL_CALL_END', toolCallId: 'timeline-tool-write' },
    { type: 'TOOL_CALL_RESULT', messageId: 'timeline-tool-write-result', toolCallId: 'timeline-tool-write', content: '文件写入成功' },
    { type: 'TEXT_MESSAGE_START', messageId: 'timeline-after-question', role: 'assistant' },
    { type: 'TEXT_MESSAGE_CONTENT', messageId: 'timeline-after-question', delta: '已记录你的选择，下面继续执行。' },
    { type: 'TEXT_MESSAGE_END', messageId: 'timeline-after-question' },
    {
      type: 'RUN_FINISHED',
      threadId: 'interrupt-regression',
      runId: 'timeline-question-two',
      outcome: {
        type: 'interrupt',
        interrupts: [{
          id: 'timeline-question-two-id',
          reason: 'langgraph:interrupt',
          metadata: {
            langgraph: {
              raw: {
                type: 'question',
                question: '还要不要继续？',
                options: [{ label: '继续', value: 'continue' }],
                allow_custom: false,
                multiple: false,
              },
            },
          },
        }],
      },
    },
  ], 9)
  await close(9)
  await page.getByText('还要不要继续？', { exact: true }).waitFor()
  const timeline = await page.evaluate(() => {
    const byText = (selector, text) => [...document.querySelectorAll(selector)].find((element) => element.textContent?.includes(text))
    const before = (a, b) => Boolean(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING))
    const firstMessage = byText('.message.agent', '想聊哪一类？')
    const firstCard = byText('.question-card', '想聊哪一类？')
    const continuationMessage = byText('.message.agent', '已记录你的选择')
    const continuationText = byText('.message-text', '已记录你的选择')
    const toolCard = byText('.tool-call-row', 'ls')
    const secondCard = byText('.question-card', '还要不要继续？')
    return {
      firstCardFound: Boolean(firstCard),
      secondCardFound: Boolean(secondCard),
      toolCardFound: Boolean(toolCard),
      continuationTextFound: Boolean(continuationText),
      firstCardInOriginalMessage: Boolean(firstMessage?.contains(firstCard)),
      continuationInOriginalMessage: Boolean(firstMessage?.textContent?.includes('已记录你的选择')),
      continuationInNewMessage: Boolean(continuationMessage && continuationMessage !== firstMessage),
      firstCardBeforeTool: before(firstCard, toolCard),
      firstCardBeforeContinuation: before(firstCard, continuationText),
      secondCardBeforeContinuation: before(secondCard, continuationText),
      firstCardBeforeSecondCard: before(firstCard, secondCard),
      cardsWithTimelineQuestions: [...document.querySelectorAll('.question-card')].filter((element) => element.textContent?.includes('想聊哪一类？') || element.textContent?.includes('还要不要继续？')).length,
    }
  })
  assert(timeline.firstCardFound, 'Timeline first question card disappeared after resume')
  assert(timeline.secondCardFound, 'Timeline second question card did not render')
  assert(timeline.toolCardFound, 'Timeline resumed tool call did not render')
  assert(timeline.continuationTextFound, 'Timeline resumed assistant text did not render')
  assert(timeline.firstCardInOriginalMessage, 'Timeline first question card moved out of its original message')
  assert(timeline.continuationInOriginalMessage, 'Timeline continuation text should stay in the original assistant turn')
  assert(!timeline.continuationInNewMessage, 'Timeline continuation text created a duplicate assistant turn')
  assert(await page.locator('.message.agent').count() === assistantAvatarsBeforeTimeline + 1, 'Resuming a run created duplicate assistant avatars')
  assert(timeline.firstCardBeforeTool, 'Timeline first question card should stay above resumed tool calls')
  assert(timeline.firstCardBeforeContinuation, 'Timeline first question card should stay above resumed text')
  assert(timeline.secondCardBeforeContinuation, 'Grouped process records should remain above the assistant conclusion')
  assert(timeline.firstCardBeforeSecondCard, 'Timeline question cards rendered out of order')
  assert(timeline.cardsWithTimelineQuestions === 2, 'Timeline should preserve both question cards')
  const compactTool = page.locator('.tool-call-row').filter({ has: page.locator('strong', { hasText: /^ls$/ }) }).last()
  assert(await compactTool.evaluate(el => !el.querySelector(':scope > .ant-collapse-item-active') && el.getBoundingClientRect().height <= 32), 'Collapsed tool row has excess height')
  await compactTool.locator(':scope > .ant-collapse-item > .ant-collapse-header').click()
  assert(await compactTool.locator('.tool-call-detail').count() === 2, 'One tool-row click should reveal both parameter and result sections')
  assert(await compactTool.getByText('调用参数', { exact: true }).isVisible(), 'Expanded tool parameters label is not visible')
  assert(await compactTool.getByText('查看结果', { exact: true }).isVisible(), 'Expanded tool result label is not visible')
  assert(await compactTool.locator('pre').first().isVisible(), 'Expanded tool parameters are not visible')
  assert(await compactTool.locator('pre').last().isVisible(), 'Expanded tool result is not visible')
  const detailStyles = await compactTool.locator('.tool-call-detail > span').first().evaluate(el => ({
    labelSize: getComputedStyle(el).fontSize,
    parentSize: getComputedStyle(el.closest('.tool-call-row')?.querySelector('.tool-call-head')).fontSize,
  }))
  assert(Number.parseFloat(detailStyles.labelSize) < Number.parseFloat(detailStyles.parentSize), 'Tool detail labels should remain visually subordinate to the parent tool row')
  assert(detailStyles.labelSize === '9px', 'Tool detail labels should use compact typography')
  await compactTool.locator(':scope > .ant-collapse-item > .ant-collapse-header').click()
  assert(await compactTool.evaluate(el => !el.querySelector(':scope > .ant-collapse-item-active')), 'Tool row did not collapse again')
  const globCard = page.locator('.tool-call-row').filter({ has: page.locator('strong', { hasText: /^glob$/ }) }).last()
  await globCard.locator(':scope > .ant-collapse-item > .ant-collapse-header').click()
  assert(await globCard.evaluate(el => getComputedStyle(el.querySelector('.tool-call-details')).rowGap === '7px'), 'Expanded glob parameter and result sections should use compact spacing')
  for (const [selector, expectedText] of [['.file-read-card', '第一行内容'], ['.file-diff-card', '写入后的内容']]) {
    const fileCard = page.locator(selector).last()
    assert(await fileCard.evaluate(el => !el.querySelector(':scope > .ant-collapse-item-active')), `${selector} should start collapsed after completion; status=${await fileCard.locator('.structured-card-status').textContent().catch(() => 'missing')}; html=${(await fileCard.evaluate(el => el.outerHTML)).slice(0, 700)}`)
    assert(await fileCard.locator('.structured-card-status').evaluate(el => !el.classList.contains('ant-tag')), `${selector} completion status should be plain text without a dark badge background`)
    await fileCard.locator(':scope > .ant-collapse-item > .ant-collapse-header').click()
    assert(await fileCard.locator('pre').filter({ hasText: expectedText }).isVisible(), `${selector} content did not expand`)
    if (selector === '.file-diff-card') {
      const diffStyles = await fileCard.locator('.diff-line').first().evaluate(el => ({
        markerSize: getComputedStyle(el.querySelector('.diff-marker')).fontSize,
        linePadding: getComputedStyle(el).paddingTop,
        rowGap: getComputedStyle(el.parentElement).rowGap,
      }))
      assert(diffStyles.markerSize === '9px', 'Diff +/- markers should use compact typography')
      assert(diffStyles.linePadding === '3px', 'Diff lines should not have excessive vertical padding')
      assert(diffStyles.rowGap === '3px', 'Removed and added diff lines should stay close together')
    }
    await fileCard.locator(':scope > .ant-collapse-item > .ant-collapse-header').click()
    assert(await fileCard.evaluate(el => !el.querySelector(':scope > .ant-collapse-item-active')), `${selector} did not collapse again`)
  }
  await page.screenshot({ path: '/Users/ray/dev/projects/deepagent-demo/output/question-timeline.png', fullPage: true })
  await page.getByRole('radio', { name: /^继续$/ }).check()
  await page.getByRole('button', { name: '提交回答', exact: true }).click()
  await page.waitForFunction(() => window.interruptRequests.length === 11)
  request = await lastRequest()
  assert(request.resume?.[0]?.interruptId === 'timeline-question-two-id', 'Timeline second resume used the wrong interrupt id')
  await emitMany([
    { type: 'TEXT_MESSAGE_START', messageId: 'scroll-stream', role: 'assistant' },
    { type: 'TEXT_MESSAGE_CONTENT', messageId: 'scroll-stream', delta: `${'流式内容第一段，用于验证用户可以在生成期间自由滚动。\n'.repeat(30)}` },
  ], 10)
  await page.getByText('流式内容第一段', { exact: false }).last().waitFor()
  const scrollBeforeStreamUpdate = await page.locator('.message-stack').evaluate(el => {
    el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - 260)
    el.dispatchEvent(new Event('scroll', { bubbles: true }))
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }))
    return el.scrollTop
  })
  await emit({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'scroll-stream', delta: `${'流式内容继续增长，但视口应保持在用户选定的位置。\n'.repeat(8)}` }, 10)
  await page.waitForTimeout(120)
  const scrollAfterStreamUpdate = await page.locator('.message-stack').evaluate(el => el.scrollTop)
  assert(Math.abs(scrollAfterStreamUpdate - scrollBeforeStreamUpdate) < 3, 'Streaming content forced the chat viewport back to the bottom after the user scrolled up')
  const scrolledDown = await page.locator('.message-stack').evaluate(el => {
    const before = el.scrollTop
    el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, before + 180)
    el.dispatchEvent(new Event('scroll', { bubbles: true }))
    return el.scrollTop > before
  })
  assert(scrolledDown, 'The user could not scroll down during streaming')
  await page.locator('.message-stack').evaluate(el => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll', { bubbles: true })) })
  await emit({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'scroll-stream', delta: '回到最新内容后，自动跟随应恢复。' }, 10)
  await page.waitForTimeout(120)
  const bottomGapAfterResume = await page.locator('.message-stack').evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)
  assert(bottomGapAfterResume < 3, 'Auto-follow did not resume after the user returned to the bottom')
  await emit({ type: 'RUN_FINISHED', threadId: 'interrupt-regression', runId: 'timeline-question-two-resume', outcome: { type: 'success' } }, 10)
  await close(10)
  await waitIdle()

  if (errors.length) throw new Error(errors.join('\n'))
  return { passed: true, checks: ['question options render as Radio without approval actions', 'single-choice selected payload', 'multiple-choice selected array payload', 'custom answer payload', 'pending approval stays visible and actionable outside collapsed process details', 'tool calls render once inside the process record', 'resuming keeps one assistant avatar', 'streaming growth respects manual scroll position'], screenshot: 'output/question-timeline.png' }
}
