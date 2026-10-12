import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const cli = ['--yes', '--package', '@playwright/cli', 'playwright-cli', '--session', process.env.PLAYWRIGHT_CLI_SESSION || 'markdown-streaming-regression']
const run = (...args) => execFileSync('npx', [...cli, ...args], { encoding: 'utf8', timeout: 120000 })
try {
  run('open', process.env.MARKDOWN_TEST_URL || 'http://127.0.0.1:5178/static/app/')
  const output = run('run-code', readFileSync(new URL(process.argv[2] || './markdown-streaming.browser.cjs', import.meta.url), 'utf8'))
  const result = output.match(/### Result\s*\n([^\n]+)/)?.[1]
  if (!result || !JSON.parse(result).passed) throw new Error(output)
  console.log(JSON.stringify(JSON.parse(result), null, 2))
} catch (error) {
  console.error(error.stdout || error.message)
  try { console.error(run('eval', '() => ({ stage: window.testStage, charts: document.querySelectorAll(".chart-canvas svg").length, diagrams: document.querySelectorAll(".mermaid-canvas svg").length, scrolling: [...document.querySelectorAll(".message-stack")].map(el => ({top:el.scrollTop,height:el.scrollHeight,viewport:el.clientHeight})), progress: document.querySelector(".agent-progress")?.textContent })')) } catch {}
  process.exitCode = 1
} finally {
  run('close')
}
