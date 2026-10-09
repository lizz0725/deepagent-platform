import { Children, isValidElement, type ReactElement } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ChartVisualization, MermaidDiagram } from './Visualizations'

export function MarkdownContent({ content, pending = false, visualizations = true }: { content: string; pending?: boolean; visualizations?: boolean }) {
  return <div className="markdown-content"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{
    pre({ children }) {
      const code = Children.toArray(children)[0]
      if (visualizations && isValidElement(code)) {
        const props = (code as ReactElement<{ className?: string; children?: unknown }>).props
        const language = props.className?.replace('language-', '').toLowerCase()
        const source = String(props.children ?? '').replace(/\n$/, '')
        if (language === 'mermaid') return <MermaidDiagram code={source} pending={pending} />
        if (language === 'chart') return <ChartVisualization value={source} pending={pending} />
      }
      return <pre>{children}</pre>
    },
  }}>{content}</ReactMarkdown></div>
}
