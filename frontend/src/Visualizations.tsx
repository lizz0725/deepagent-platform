import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, InputNumber, Modal, Slider } from 'antd'
import { Disclosure } from './Disclosure'
import { Maximize2, X } from 'lucide-react'
import { chartOption, parseChart, validateMermaid, type ChartSpec } from './visualization-spec'
import { CanvasZoomContext, ZoomableCanvas } from './ZoomableCanvas'

function ExpandedVisualization({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const [resetVersion, setResetVersion] = useState(0)
  const [zoom, setZoom] = useState(100)
  const [zoomInput, setZoomInput] = useState('100')
  const updateZoom = (value: number) => {
    const next = Number.isFinite(value) ? Math.min(400, Math.max(25, value)) : zoom
    setZoom(next)
    setZoomInput(String(Number(next.toFixed(2))))
  }
  return <Modal open centered className="visualization-dialog" title="放大查看图形" width="min(1200px, 92vw)" footer={null} onCancel={onClose} destroyOnHidden closeIcon={<X size={20} />} closable={{ 'aria-label': '关闭放大窗口' }}
    styles={{ container: { height: '90dvh', display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden' }, header: { padding: '16px 20px', margin: 0, borderBottom: '1px solid #e5e7eb' }, body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } }}>
    <div className="visualization-zoom-controls">
      <label htmlFor="visualization-zoom">缩放</label>
      <Slider id="visualization-zoom" ariaLabelForHandle="图形缩放比例" min={25} max={400} step={0.1} value={zoom} onChange={updateZoom} />
      <div className="visualization-zoom-value"><InputNumber<string> aria-label="自定义缩放百分比" min="25" max="400" step="0.1" stringMode value={zoomInput || null} onChange={value => setZoomInput(value ?? '')} onBlur={() => updateZoom(zoomInput.trim() ? Number(zoomInput) : zoom)} onPressEnter={() => updateZoom(zoomInput.trim() ? Number(zoomInput) : zoom)} />%</div>
      <Button onClick={() => { updateZoom(100); setResetVersion(version => version + 1) }}>重置</Button>
    </div>
    <div className="visualization-dialog-content"><CanvasZoomContext.Provider value={{ zoom, updateZoom, resetVersion }}>{children}</CanvasZoomContext.Provider></div>
  </Modal>
}

function ExpandVisualization({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <><Button type="text" className="visualization-expand" aria-label="放大查看图形" title="放大查看" icon={<Maximize2 size={18} />} onClick={() => setOpen(true)} />{open && <ExpandedVisualization onClose={() => setOpen(false)}>{children}</ExpandedVisualization>}</>
}

export function VisualizationFallback({ source, error }: { source: string; error?: string }) {
  return <div className="visualization-fallback">{error && <p role="alert">图形暂时无法渲染：{error}</p>}<Disclosure label="查看原始内容"><pre>{source}</pre></Disclosure></div>
}

export function MermaidDiagram({ code, pending = false, expanded = false }: { code: string; pending?: boolean; expanded?: boolean }) {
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
  return <figure className="visualization mermaid-visualization">{!expanded && !error && <ExpandVisualization><MermaidDiagram code={code} expanded /></ExpandVisualization>}<ZoomableCanvas><div ref={target} hidden={Boolean(error)} className="mermaid-canvas" role="img" aria-label="Mermaid 图形" /></ZoomableCanvas>{error ? <VisualizationFallback source={code} error={error} /> : <Disclosure label="查看图形定义"><pre>{code}</pre></Disclosure>}</figure>
}

function DataTable({ spec }: { spec: ChartSpec }) {
  return <Disclosure className="chart-data" label={`查看数据（${spec.data.length} 行）`}><div className="chart-table-scroll"><table><thead><tr><th>{spec.xLabel || spec.xField}</th>{spec.series.map(s => <th key={s.field}>{s.name || s.field}</th>)}</tr></thead><tbody>{spec.data.map((row, i) => <tr key={i}><td>{row[spec.xField]}</td>{spec.series.map(s => <td key={s.field}>{row[s.field] ?? '—'}</td>)}</tr>)}</tbody></table></div></Disclosure>
}

function ValidChart({ spec, expanded = false }: { spec: ChartSpec; expanded?: boolean }) {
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
  return <figure className="visualization chart-visualization">{!expanded && !error && <ExpandVisualization><ValidChart spec={spec} expanded /></ExpandVisualization>}{spec.title && <figcaption>{spec.title}</figcaption>}{error && <p role="alert">图表暂时无法渲染：{error}</p>}<ZoomableCanvas><div ref={target} className="chart-canvas" aria-label={spec.title || '数据图表'} /></ZoomableCanvas>{spec.timeline && spec.data.length > 1 && <div className="chart-controls"><Button onClick={() => { if (playing) setPlaying(false); else { if (count >= spec.data.length) setCount(1); setPlaying(true) } }}>{playing ? '暂停' : '播放变化'}</Button><label>进度 <Slider ariaLabelForHandle="图表时间进度" min={1} max={spec.data.length} value={count} onChange={value => { setPlaying(false); setCount(value) }} /></label><output aria-live="polite">{count}/{spec.data.length}</output></div>}{spec.source && <p className="chart-source">数据来源：{spec.source}</p>}<DataTable spec={spec} /></figure>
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
