import { memo, type ReactNode } from 'react'
import type { Root, Element, Text } from 'hast'
import { Streamdown, defaultRehypePlugins, type CustomRendererProps, type PluginConfig } from 'streamdown'
import { code } from '@streamdown/code'
import { ChartVisualization, MermaidDiagram } from './Visualizations'

const ChartRenderer = memo(function ChartRenderer({ code, isIncomplete }: CustomRendererProps) {
  return <ChartVisualization value={code} pending={isIncomplete} />
})

const MermaidRenderer = memo(function MermaidRenderer({ code, isIncomplete }: CustomRendererProps) {
  return <MermaidDiagram code={code} pending={isIncomplete} />
})

// Stable renderer identities preserve completed diagrams as tokens arrive.
const visualizationPlugins: PluginConfig = {
  code,
  renderers: [
    { language: 'chart', component: ChartRenderer },
    { language: 'mermaid', component: MermaidRenderer },
  ],
}
const textPlugins: PluginConfig = { code }
const controls = { code: { copy: true, download: false }, table: false, mermaid: false, image: false }
const translations = { copyCode: '复制代码', copied: '已复制' }
// Preserve semantic emphasis and the existing theme's strong selectors without
// depending on Streamdown's Tailwind utility classes.
function MarkdownStrong({ children }: { children?: ReactNode }) {
  return <strong>{children}</strong>
}
const components = { strong: MarkdownStrong }
const linkSafety = { enabled: false }
// Keep raw HTML uninterpreted, as in the previous Markdown renderer.
// Decorate prose symbols without changing message text or touching code.
function proseSymbols() {
  return (tree: Root) => {
    const decorate = (parent: Root | Element) => {
      if (parent.type === 'element' && ['code', 'pre', 'svg', 'math'].includes(parent.tagName)) return
      for (let index = parent.children.length - 1; index >= 0; index--) {
        const node = parent.children[index]
        if (node.type === 'element') { decorate(node); continue }
        if (node.type !== 'text') continue
        const decorated = node.value.split(/([★☆]+|[✓✔]+|[✗✘]+)/u).filter(Boolean).map((value): Text | Element => {
          const tone = /^[★☆]/u.test(value) ? 'star' : /^[✓✔]/u.test(value) ? 'positive' : /^[✗✘]/u.test(value) ? 'negative' : null
          return tone ? { type: 'element', tagName: 'span', properties: { className: ['prose-symbol', `prose-symbol-${tone}`] }, children: [{ type: 'text', value }] } : { type: 'text', value }
        })
        parent.children.splice(index, 1, ...decorated)
      }
    }
    decorate(tree)
  }
}
const rehypePlugins = [defaultRehypePlugins.sanitize, proseSymbols, defaultRehypePlugins.harden]

export const MarkdownContent = memo(function MarkdownContent({ content, pending = false, visualizations = true }: { content: string; pending?: boolean; visualizations?: boolean }) {
  return <Streamdown
    className="markdown-content"
    mode="streaming"
    isAnimating={pending}
    parseIncompleteMarkdown={pending}
    plugins={visualizations ? visualizationPlugins : textPlugins}
    components={components}
    rehypePlugins={rehypePlugins}
    controls={controls}
    translations={translations}
    linkSafety={linkSafety}
    lineNumbers={false}
  >{content}</Streamdown>
})
