// Run against Vite with playwright-cli run-code. No agent/model calls required.
async (page) => {
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluate(async () => {
    window.markdownFixture = await import('/static/app/tests/markdown-streaming-harness.tsx')
  })
  const fixture = page.locator('#markdown-streaming-fixture')
  const render = async (content, pending = true, visualizations = true) => {
    await page.evaluate(({ content, pending, visualizations }) => {
      window.markdownFixture.render(content, pending, visualizations)
    }, { content, pending, visualizations })
  }
  const chart = { type: 'line', title: '流式测试', xField: 'month', series: [{ field: 'value' }], data: [{ month: '一月', value: 10 }, { month: '二月', value: 20 }], timeline: true }
  const opening = '```chart\n'
  await render(opening + '{"type":"li')
  await fixture.getByRole('status').waitFor()
  if (await fixture.locator('.chart-canvas').count()) throw new Error('Incomplete chart rendered early')
  const complete = opening + JSON.stringify(chart) + '\n```\n\n'
  await render(complete + '继续输出')
  await fixture.locator('.chart-canvas svg').waitFor()
  await page.evaluate(() => { window.originalChartSvg = document.querySelector('#markdown-streaming-fixture .chart-canvas svg') })
  await fixture.getByRole('button', { name: '查看数据（2 行）', exact: true }).click()
  await fixture.locator('.chart-data table').waitFor()
  await fixture.getByRole('button', { name: '查看数据（2 行）', exact: true }).click()
  if (await fixture.locator('.chart-data table').isVisible()) throw new Error('Chart data did not collapse')
  for (let i = 0; i < 12; i++) {
    const tail = `继续输出 ${'文字'.repeat(i + 1)}`
    await render(complete + tail)
    await fixture.getByText(tail, { exact: true }).waitFor()
    await page.waitForFunction(() => document.querySelector('#markdown-streaming-fixture .chart-canvas svg') === window.originalChartSvg)
  }
  await render(complete + '输出结束', false)
  await fixture.getByText('输出结束', { exact: true }).waitFor()
  if (!await page.evaluate(() => document.querySelector('#markdown-streaming-fixture .chart-canvas svg') === window.originalChartSvg)) throw new Error('Chart replaced on stream completion')
  await fixture.getByRole('button', { name: '放大查看图形' }).click()
  const dialog = page.getByRole('dialog', { name: '放大查看图形' })
  await dialog.locator('.chart-canvas svg').waitFor()
  if (!await dialog.evaluate(element => element.getAttribute('aria-modal') === 'true')) throw new Error('Expanded chart is not modal')
  if (!await page.evaluate(() => document.querySelector('.visualization-dialog .chart-canvas').clientHeight > document.querySelector('#markdown-streaming-fixture .chart-canvas').clientHeight)) throw new Error('Expanded chart did not grow')
  await page.evaluate(() => {
    window.expandedChartSvg = document.querySelector('.visualization-dialog .chart-canvas svg')
    const bounds = document.querySelector('.visualization-dialog').getBoundingClientRect()
    window.originalModalBounds = { width: bounds.width, height: bounds.height }
    window.originalTitleSize = getComputedStyle(document.querySelector('.visualization-dialog figcaption')).fontSize
  })
  await dialog.getByRole('spinbutton', { name: '自定义缩放百分比' }).fill('137.5')
  await dialog.getByRole('spinbutton', { name: '自定义缩放百分比' }).press('Enter')
  await page.waitForFunction(() => Math.abs(new DOMMatrix(getComputedStyle(document.querySelector('.visualization-pan-surface')).transform).a - 1.375) < 0.001)
  await dialog.getByRole('slider', { name: '图形缩放比例' }).press('End')
  await page.waitForFunction(() => Math.abs(new DOMMatrix(getComputedStyle(document.querySelector('.visualization-pan-surface')).transform).a - 4) < 0.001)
  if (!await page.evaluate(() => {
    const bounds = document.querySelector('.visualization-dialog').getBoundingClientRect()
    return bounds.width === window.originalModalBounds.width && bounds.height === window.originalModalBounds.height && getComputedStyle(document.querySelector('.visualization-dialog figcaption')).fontSize === window.originalTitleSize
  })) throw new Error('Canvas zoom changed dialog size or title')
  if (!await page.evaluate(() => document.querySelector('.visualization-dialog .chart-canvas svg') === window.expandedChartSvg)) throw new Error('Zoom replaced chart instance')
  await dialog.getByRole('button', { name: '重置', exact: true }).click()
  await page.waitForFunction(() => Math.abs(new DOMMatrix(getComputedStyle(document.querySelector('.visualization-pan-surface')).transform).a - 1) < 0.001)
  await dialog.locator('.visualization-pan-viewport').evaluate(element => {
    const bounds = element.getBoundingClientRect()
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: -30, ctrlKey: true, clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2, bubbles: true, cancelable: true }))
  })
  await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('.visualization-pan-surface')).transform).a > 1)
  await dialog.locator('.visualization-pan-viewport').evaluate(element => element.dispatchEvent(new WheelEvent('wheel', { deltaX: 40, deltaY: 20, bubbles: true, cancelable: true })))
  await page.waitForFunction(() => {
    const matrix = new DOMMatrix(getComputedStyle(document.querySelector('.visualization-pan-surface')).transform)
    return matrix.e === -40 && matrix.f === -20
  })
  const bounds = await dialog.locator('.visualization-pan-viewport').boundingBox()
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width / 2 + 50, bounds.y + bounds.height / 2 + 30)
  await page.mouse.up()
  await page.waitForFunction(() => {
    const matrix = new DOMMatrix(getComputedStyle(document.querySelector('.visualization-pan-surface')).transform)
    return matrix.e === 10 && matrix.f === 10
  })
  await dialog.getByRole('button', { name: '重置', exact: true }).click()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.visualization-pan-surface')).transform === 'matrix(1, 0, 0, 1, 0, 0)')
  await dialog.getByRole('button', { name: '关闭放大窗口' }).press('Escape')
  await dialog.waitFor({ state: 'detached' })
  if (!await page.evaluate(() => document.querySelector('#markdown-streaming-fixture .chart-canvas svg') === window.originalChartSvg)) throw new Error('Opening modal replaced original chart')
  await fixture.getByRole('button', { name: '放大查看图形' }).click()
  await dialog.getByRole('button', { name: '关闭放大窗口' }).click()
  await dialog.waitFor({ state: 'detached' })
  const mermaid = '```mermaid\nflowchart LR\n A[开始] --> B[结束]\n```\n\n'
  await render(mermaid + '流程说明')
  await fixture.locator('.mermaid-canvas svg').waitFor()
  await page.evaluate(() => { window.originalMermaidSvg = document.querySelector('#markdown-streaming-fixture .mermaid-canvas svg') })
  await render(mermaid + '流程说明继续输出')
  await fixture.getByText('流程说明继续输出', { exact: true }).waitFor()
  if (!await page.evaluate(() => document.querySelector('#markdown-streaming-fixture .mermaid-canvas svg') === window.originalMermaidSvg)) throw new Error('Mermaid replaced during streaming')
  await fixture.getByRole('button', { name: '放大查看图形' }).click()
  await dialog.locator('.mermaid-canvas svg').waitFor()
  await dialog.getByRole('spinbutton', { name: '自定义缩放百分比' }).fill('200')
  await dialog.getByRole('spinbutton', { name: '自定义缩放百分比' }).press('Enter')
  await page.waitForFunction(() => Math.abs(new DOMMatrix(getComputedStyle(document.querySelector('.visualization-pan-surface')).transform).a - 2) < 0.001)
  await dialog.getByRole('button', { name: '关闭放大窗口' }).click()
  await dialog.waitFor({ state: 'detached' })
  if (!await page.evaluate(() => document.querySelector('#markdown-streaming-fixture .mermaid-canvas svg') === window.originalMermaidSvg)) throw new Error('Opening modal replaced original Mermaid')
  await render('**中文加粗', true)
  await fixture.locator('strong').waitFor()
  await render('| 项目 | 数值 |\n| --- | --- |\n| A | 10 |\n\n```js\nconst answer = 42\n```\n\n[链接](https://example.com)', false)
  await fixture.locator('table td').first().waitFor()
  if (await fixture.locator('table td').count() !== 2) throw new Error('GFM table failed')
  await fixture.locator('pre').filter({ hasText: 'const answer = 42' }).waitFor()
  await fixture.locator('a[href^="https://example.com"]').waitFor()
  await render(complete, false, false)
  await fixture.locator('pre').waitFor()
  if (await fixture.locator('.chart-canvas').count()) throw new Error('Text-only message rendered a chart')
  await render('```chart\n{"type":"invalid"}\n```', false)
  await fixture.getByRole('alert').waitFor()
  await render('<img src=x onerror="window.markdownXss=true">\n\n[unsafe](javascript:alert(1))', false)
  await page.waitForFunction(() => document.querySelector('#markdown-streaming-fixture').textContent.includes('<img src=x onerror="window.markdownXss=true">'))
  if (await fixture.locator('img,script,a[href^="javascript:"]').count()) throw new Error('Unsafe HTML/URL was rendered')
  if (errors.length) throw new Error(errors.join('\n'))
  await render('# Streamdown 验证\n\n**中文**、表格、代码与流式图表。\n\n' + complete + '\n' + mermaid, false)
  await fixture.locator('.chart-canvas svg').waitFor()
  await fixture.locator('.mermaid-canvas svg').waitFor()
  return { passed: true, checks: ['incomplete chart placeholder', 'closed chart during streaming', 'chart retained across tokens and completion', 'chart and Mermaid enlarged in modal', 'fixed dialog and title, canvas-only zoom, trackpad pinch and pan, mouse drag and reset', 'Escape and close button dismiss modal without replacing originals', 'Mermaid retained across tokens', 'incomplete emphasis', 'GFM table', 'ordinary code', 'text-only mode', 'invalid chart fallback', 'raw HTML and unsafe URL protection'], pageErrors: errors }
}
