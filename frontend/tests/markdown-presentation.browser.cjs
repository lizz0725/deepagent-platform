async (page) => {
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluate(async () => { window.fixture = await import('/static/app/tests/markdown-streaming-harness.tsx') })
  const content = '## 📊 国内常用服务\n\n**★★★ 主流、文档齐全** · ⭐ 推荐 · ✅ 可用 · ⚠️ 需要核实\n\n✓ 已通过　✗ 不支持\n\n| 服务 | 提供方 | 计费 | 备注 |\n| :--- | :--- | ---: | :--- |\n| **Web Search API** | 博查 Bocha | 0.03 | 专为 LLM 设计，返回正文 |\n| web_search 工具 | 智谱 BigModel | 0.01 | 接入简单 |\n| 联网搜索 | 阿里云百炼 | 0.02 | 适合已有云服务的项目 |\n\n普通代码 `★ ✓ ✗` 保持原样。\n\n```text\n★ ✓ ✗\n```'
  await page.evaluate(content => window.fixture.render(content, false), content)
  const fixture = page.locator('#markdown-streaming-fixture')
  await fixture.locator('table').waitFor()
  if (await fixture.locator('.prose-symbol').count() !== 3) throw new Error('Unexpected symbol decoration, possibly changed code')
  const star = await fixture.locator('.prose-symbol-star').evaluate(el => ({text:el.textContent,color:getComputedStyle(el).color}))
  if (star.text !== '★★★' || star.color !== 'rgb(167, 123, 36)') throw new Error('Star text or color is incorrect')
  if (await fixture.locator('code .prose-symbol').count()) throw new Error('Code was decorated')
  const header = fixture.locator('th').nth(2)
  if (await header.evaluate(el => getComputedStyle(el).textAlign) !== 'right') throw new Error('Markdown alignment was lost')
  const wrapper = fixture.locator('[data-streamdown="table-wrapper"]')
  if (await wrapper.evaluate(el => getComputedStyle(el).borderRadius) !== '10px') throw new Error('Missing rounded table style')
  await page.setViewportSize({width:1200,height:950})
  await page.screenshot({path:'/tmp/deepagent-markdown-presentation.png',fullPage:true})
  await page.setViewportSize({width:390,height:844})
  if (!await wrapper.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).overflowX === 'auto')) throw new Error('Mobile table is not horizontally scrollable')
  await page.evaluate(content => window.fixture.render(content + '\n\n★', true), content)
  await fixture.locator('.prose-symbol-star').nth(1).waitFor()
  if (errors.length) throw new Error(errors.join('\n'))
  return {passed:true, symbols:true, codePreserved:true, tableAlignment:true, mobileScrolling:true, streaming:true}
}
