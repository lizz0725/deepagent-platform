async (page) => {
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluate(async () => {
    window.copiedCode = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => window.copiedCode.push(text) } })
    window.markdownFixture = await import('/static/app/tests/markdown-streaming-harness.tsx')
  })
  const fixture = page.locator('#markdown-streaming-fixture')
  const render = async (content, pending = false) => page.evaluate(({content, pending}) => window.markdownFixture.render(content, pending), {content, pending})
  const json = '{\n  "name": "测试",\n  "enabled": true,\n  "count": 42\n}'
  const python = '# 示例\nimport os\n\ndef hello(name):\n    return f"Hello {name}"'
  await render('```json\n' + json + '\n```\n\n```python\n' + python + '\n```')
  await page.waitForFunction(() => {
    const blocks = document.querySelectorAll('#markdown-streaming-fixture [data-streamdown="code-block"]')
    return blocks.length === 2 && [...blocks].every(block => new Set([...block.querySelectorAll('pre span[style]')].map(el => getComputedStyle(el).color)).size >= 3)
  })
  const buttons = fixture.getByRole('button', {name:'复制代码', exact:true})
  await buttons.first().click()
  await fixture.locator('output').getByText('已复制', {exact:true}).waitFor()
  await buttons.nth(1).click()
  const copied = await page.evaluate(() => window.copiedCode)
  if (copied[0] !== json + '\n' || copied[1] !== python + '\n') throw new Error('Copy changed source: ' + JSON.stringify(copied))
  const header = await fixture.locator('[data-streamdown="code-block-header"]').first().boundingBox()
  const button = await buttons.first().boundingBox()
  if (!header || !button || Math.abs((button.y + button.height / 2) - (header.y + header.height / 2)) > 4) throw new Error('Copy button is not aligned with code header')
  await page.screenshot({path:'/tmp/deepagent-code-blocks.png', fullPage:true})
  await render('```python\nimport os\ndef partial(', true)
  await fixture.locator('pre').getByText('def partial(', {exact:false}).waitFor()
  if (!await fixture.getByRole('button', {name:'复制代码'}).isDisabled()) throw new Error('Incomplete streaming code should not be copied as complete')
  await render('')
  await fixture.locator('[data-streamdown="code-block"]').waitFor({state:'detached'})
  await render('```unknown-language\n<raw> & text\n```\n\nInline `keep me`')
  await fixture.locator('pre').getByText('<raw> & text', {exact:false}).waitFor()
  await fixture.getByRole('button', {name:'复制代码'}).click()
  if (await page.evaluate(() => window.copiedCode.at(-1)) !== '<raw> & text\n') throw new Error('Unknown language source was not preserved')
  if (errors.length) throw new Error(errors.join('\n'))
  return {passed:true, highlighted:['json','python'], copiedSource:true, streaming:true, unknownLanguage:true, headerAligned:true}
}
