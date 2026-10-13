async (page) => {

async function expectVisible(locator, label) {
  if (!await locator.isVisible()) throw new Error(`${label} is not visible`)
}

  page.setDefaultTimeout(20000)
  const conversation = {
    thread_id: 'chat-navigation-regression',
    title: '快速定位与消息操作',
    agent_id: 'test-agent',
    agent_version: 10
  }
  const iso = index => `2026-10-12T0${Math.floor(index / 6)}:${String((index * 7) % 60).padStart(2, '0')}:00.000Z`
  const messages = Array.from({ length: 20 }, (_, index) => [
    {
      role: 'user',
      content: `第 ${index + 1} 轮用户问题：请分析第 ${index + 1} 组业务指标，并给出重点。`,
      created_at: iso(index)
    },
    {
      role: 'agent',
      content: `第 ${index + 1} 轮助手回答：这里是对第 ${index + 1} 组指标的详细说明。\n\n` + '补充段落内容。\n\n'.repeat(6),
      created_at: index === 3 ? null : iso(index + 1)
    }
  ]).flat()

  await page.addInitScript(() => {
    window.copiedMessages = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async text => { window.copiedMessages.push(text) }
      }
    })
  })

  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    const json = path === '/api/me'
      ? { id: 'test', username: 'tester' }
      : path === '/api/agents'
        ? { items: [{ id: 'test-agent', name: '测试智能体', icon: '✦', version: 10 }] }
        : path === '/api/conversations'
          ? [conversation]
          : path.endsWith('/messages')
            ? { conversation, messages }
            : {}
    await route.fulfill({ json })
  })

  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.reload()
  await page.getByRole('button', { name: /快速定位与消息操作/ }).click()
  await page.getByText('第 20 轮助手回答', { exact: false }).waitFor()

  const stack = page.locator('.message-stack')
  const stackBox = await stack.boundingBox()
  if (!stackBox || stackBox.width <= 1100) {
    throw new Error(`Desktop chat stack is still too narrow: ${stackBox?.width}`)
  }

  const markers = page.locator('.chat-turn-marker')
  const markerCount = await markers.count()
  if (markerCount !== 20) throw new Error(`Expected 20 chat turn markers, got ${markerCount}`)
  await expectVisible(markers.first(), 'first quick navigation marker')

  await markers.nth(4).hover()
  await page.locator('.chat-turn-tooltip strong').filter({ hasText: '第 5 轮用户问题' }).waitFor()
  await page.locator('.chat-turn-tooltip span').filter({ hasText: '第 5 轮助手回答' }).waitFor()
  const tooltipStyle = await page.locator('.chat-turn-tooltip').evaluate(el => {
    const container = el.parentElement
    const style = getComputedStyle(container)
    return { background: style.backgroundColor, color: style.color, borderColor: style.borderTopColor }
  })
  if (tooltipStyle.background !== 'rgb(255, 255, 255)' || tooltipStyle.color !== 'rgb(82, 97, 116)') {
    throw new Error(`Quick navigation preview should use the light chat theme: ${JSON.stringify(tooltipStyle)}`)
  }

  const beforeJumpTop = await stack.evaluate(el => el.scrollTop)
  await markers.first().click()
  await page.waitForFunction(() => document.querySelector('.message-stack')?.scrollTop < 80)
  const afterJumpTop = await stack.evaluate(el => el.scrollTop)
  if (afterJumpTop >= beforeJumpTop) throw new Error('Quick navigation click did not move upward')
  const firstMessageTopGap = await page.locator('[data-message-index="0"]').evaluate(el => {
    const viewport = document.querySelector('.message-stack').getBoundingClientRect()
    return Math.abs(el.getBoundingClientRect().top - viewport.top)
  })
  if (firstMessageTopGap > 64) throw new Error(`First user message did not align near viewport top: ${firstMessageTopGap}px`)

  const firstMessage = page.locator('[data-message-index="0"]')
  const firstTime = firstMessage.locator('time')
  await expectVisible(firstTime, 'message timestamp')
  const firstDateTime = await firstTime.getAttribute('datetime')
  if (!firstDateTime?.startsWith('2026-10-12T00:00:00')) throw new Error(`Unexpected timestamp datetime: ${firstDateTime}`)

  const unknownTime = page.locator('[data-message-index="7"] time')
  await expectVisible(unknownTime, 'legacy unknown timestamp')
  if ((await unknownTime.textContent())?.trim() !== '时间未记录') throw new Error('Legacy message did not display the unknown-time fallback')

  await firstMessage.hover()
  await firstMessage.getByRole('button', { name: '复制消息', exact: true }).click()
  const copied = await page.evaluate(() => window.copiedMessages.at(-1))
  if (copied !== messages[0].content) throw new Error(`Copy action wrote the wrong content: ${copied}`)

  await stack.evaluate(el => {
    el.scrollTop = el.scrollHeight
    el.dispatchEvent(new Event('scroll'))
  })
  await markers.nth(1).click()
  await page.waitForFunction(() => document.querySelector('.message-stack')?.scrollTop < 500)
  await stack.evaluate(el => { const text = document.createElement('p'); text.textContent = '模拟流式新增内容'; el.firstElementChild.append(text) })
  await page.waitForTimeout(250)
  const retainedTop = await stack.evaluate(el => el.scrollTop)
  if (retainedTop > 520) throw new Error(`Manual quick jump was pulled back by autoscroll: ${retainedTop}`)

  await markers.nth(1).hover()
  await page.waitForTimeout(400)
  await page.screenshot({ path: '/tmp/deepagent-chat-navigation.png' })
  await page.setViewportSize({ width: 900, height: 900 })
  await page.waitForTimeout(100)
  const visibleNarrowMarkers = await page.locator('.chat-turn-marker:visible').count()
  if (visibleNarrowMarkers !== 0) throw new Error(`Quick navigation rail should hide on narrow viewports, got ${visibleNarrowMarkers} visible markers`)
  const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  if (horizontalOverflow > 2) throw new Error(`Narrow viewport has horizontal overflow: ${horizontalOverflow}px`)

  return {
    passed: true,
    checks: [
      'desktop chat stack is wider than 1100px',
      'quick navigation markers are generated per user turn',
      'marker hover previews user and assistant excerpts',
      'marker click jumps without autoscroll pullback',
      'timestamps render known and legacy unknown values',
      'message hover copy writes raw content',
      'rail hides on narrow viewport without horizontal overflow'
    ]
  }
}
