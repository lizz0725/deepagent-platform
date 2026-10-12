import { createRoot } from 'react-dom/client'
import { UiProvider } from '../src/UiProvider'
import { MarkdownContent } from '../src/MarkdownContent'

// Browser-only fixture, served by Vite; not imported by the application.
const element = document.createElement('div')
element.id = 'markdown-streaming-fixture'
element.className = 'chat-shell premium-light'
element.style.cssText = 'max-width:900px;margin:24px auto;padding:24px;background:white;color:#344054'
document.getElementById('root')!.hidden = true
document.body.append(element)
const root = createRoot(element)
export function render(content: string, pending = true, visualizations = true) {
  root.render(<UiProvider><MarkdownContent content={content} pending={pending} visualizations={visualizations} /></UiProvider>)
}
