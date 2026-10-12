import { memo, type ReactNode } from 'react'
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
const rehypePlugins = [defaultRehypePlugins.sanitize, defaultRehypePlugins.harden]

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
