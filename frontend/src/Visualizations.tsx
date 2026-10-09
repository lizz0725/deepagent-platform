import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { chartOption, parseChart, validateMermaid, type ChartSpec } from './visualization-spec'

export function VisualizationFallback({ source, error }: { source: string; error?: string }) {
  return <div className="visualization-fallback">{error && <p role="alert">图形暂时无法渲染：{error}</p>}<details><summary>查看原始内容</summary><pre>{source}</pre></details></div>
}

export function MermaidDiagram({ code, pending = false }: { code: string; pending?: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const target = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (pending) return
    let active = true
    setError('')
    const element = target.current
    if (element) element.replaceChildren()
    async function render() {
      try {
        validateMermaid(code)
        const { default: mermaid } = await import('mermaid')
        if (!active) return
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, maxTextSize: 40000, maxEdges: 500, flowchart: { htmlLabels: false } })
        const { svg } = await mermaid.render(`diagram${id}`, code)
        if (active && target.current) target.current.innerHTML = svg
      } catch (e) { if (active) setError(e instanceof Error ? e.message : '图形语法错误') }
    }
    void render()
    return () => { active = false }
  }, [code, id, pending])
  if (pending) return <div className="visualization-pending" role="status">流程图生成中…</div>
  return <figure className="visualization mermaid-visualization"><div ref={target} hidden={Boolean(error)} className="mermaid-canvas" role="img" aria-label="Mermaid 图形" />{error ? <VisualizationFallback source={code} error={error} /> : <details><summary>查看图形定义</summary><pre>{code}</pre></details>}</figure>
}

function DataTable({ spec }: { spec: ChartSpec }) {
  return <details className="chart-data"><summary>查看数据（{spec.data.length} 行）</summary><div className="chart-table-scroll"><table><thead><tr><th>{spec.xLabel || spec.xField}</th>{spec.series.map(s => <th key={s.field}>{s.name || s.field}</th>)}</tr></thead><tbody>{spec.data.map((row, i) => <tr key={i}><td>{row[spec.xField]}</td>{spec.series.map(s => <td key={s.field}>{row[s.field] ?? '—'}</td>)}</tr>)}</tbody></table></div></details>
}

function ValidChart({ spec }: { spec: ChartSpec }) {
  const target = useRef<HTMLDivElement>(null)
  const instance = useRef<import('echarts').ECharts | null>(null)
  const [error, setError] = useState('')
  const [count, setCount] = useState(spec.data.length)
  const [playing, setPlaying] = useState(false)
  useEffect(() => { setCount(spec.data.length); setPlaying(false) }, [spec])
  useEffect(() => {
    let active = true
    let observer: ResizeObserver | undefined
    async function mount() {
      try {
        const echarts = await import('./echarts-runtime')
        if (!active || !target.current) return
        instance.current = echarts.init(target.current, undefined, { renderer: 'svg' })
        instance.current.setOption(chartOption(spec))
        observer = new ResizeObserver(() => instance.current?.resize())
        observer.observe(target.current)
      } catch (e) { if (active) setError(e instanceof Error ? e.message : '图表加载失败') }
    }
    setError('')
    void mount()
    return () => { active = false; observer?.disconnect(); instance.current?.dispose(); instance.current = null }
  }, [spec])
  useEffect(() => {
    try { instance.current?.setOption(chartOption(spec, count), { notMerge: true }) }
    catch (e) { setError(e instanceof Error ? e.message : '图表更新失败'); setPlaying(false) }
  }, [spec, count])
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setCount(current => Math.min(current + 1, spec.data.length)), 650)
    return () => window.clearInterval(timer)
  }, [playing, spec.data.length])
  useEffect(() => { if (count >= spec.data.length) setPlaying(false) }, [count, spec.data.length])
  return <figure className="visualization chart-visualization">{spec.title && <figcaption>{spec.title}</figcaption>}{error && <p role="alert">图表暂时无法渲染：{error}</p>}<div ref={target} className="chart-canvas" aria-label={spec.title || '数据图表'} />{spec.timeline && spec.data.length > 1 && <div className="chart-controls"><button type="button" onClick={() => { if (playing) setPlaying(false); else { if (count >= spec.data.length) setCount(1); setPlaying(true) } }}>{playing ? '暂停' : '播放变化'}</button><label>进度 <input aria-label="图表时间进度" type="range" min={1} max={spec.data.length} value={count} onChange={e => { setPlaying(false); setCount(Number(e.target.value)) }} /></label><output aria-live="polite">{count}/{spec.data.length}</output></div>}{spec.source && <p className="chart-source">数据来源：{spec.source}</p>}<DataTable spec={spec} /></figure>
}

export function ChartVisualization({ value, pending = false }: { value: unknown; pending?: boolean }) {
  const parsed = useMemo(() => {
    if (pending) return null
    try { return { spec: parseChart(value) } } catch (e) { return { error: e instanceof Error ? e.message : '图表数据无效' } }
  }, [value, pending])
  if (!parsed) return <div className="visualization-pending" role="status">图表生成中…</div>
  if (!parsed.spec) return <VisualizationFallback source={typeof value === 'string' ? value : JSON.stringify(value, null, 2) || ''} error="图表数据格式无效，请检查字段和数值" />
  return <ValidChart spec={parsed.spec} />
}
