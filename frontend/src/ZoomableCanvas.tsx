import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

export const CanvasZoomContext = createContext<{ zoom: number; updateZoom: (value: number) => void; resetVersion: number } | null>(null)

export function ZoomableCanvas({ children }: { children: ReactNode }) {
  const controls = useContext(CanvasZoomContext)
  const viewport = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; id: number } | null>(null)
  const gestureZoom = useRef(100)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  useEffect(() => { setPan({ x: 0, y: 0 }) }, [controls?.resetVersion])
  useEffect(() => {
    const element = viewport.current
    if (!element || !controls) return
    const zoomAt = (next: number, clientX: number, clientY: number) => {
      next = Math.min(400, Math.max(25, next))
      const bounds = element.getBoundingClientRect()
      const anchor = { x: clientX - bounds.left - bounds.width / 2, y: clientY - bounds.top - bounds.height / 2 }
      const ratio = next / controls.zoom
      setPan(previous => ({ x: anchor.x - (anchor.x - previous.x) * ratio, y: anchor.y - (anchor.y - previous.y) * ratio }))
      controls.updateZoom(next)
    }
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1
      if (event.ctrlKey || event.metaKey) zoomAt(controls.zoom * Math.exp(-event.deltaY * unit * 0.01), event.clientX, event.clientY)
      else setPan(previous => ({ x: previous.x - event.deltaX * unit, y: previous.y - event.deltaY * unit }))
    }
    const gestureStart = (event: Event) => { event.preventDefault(); gestureZoom.current = controls.zoom }
    const gestureChange = (event: Event) => {
      event.preventDefault()
      const gesture = event as Event & { scale: number; clientX: number; clientY: number }
      if (Number.isFinite(gesture.scale)) zoomAt(gestureZoom.current * gesture.scale, gesture.clientX, gesture.clientY)
    }
    element.addEventListener('wheel', wheel, { passive: false, capture: true })
    element.addEventListener('gesturestart', gestureStart, { passive: false })
    element.addEventListener('gesturechange', gestureChange, { passive: false })
    return () => {
      element.removeEventListener('wheel', wheel, true)
      element.removeEventListener('gesturestart', gestureStart)
      element.removeEventListener('gesturechange', gestureChange)
    }
  }, [controls])
  if (!controls) return <>{children}</>
  return <div ref={viewport} className="visualization-pan-viewport" aria-label="图形画布：捏合缩放，双指滚动或拖动平移" onPointerDown={event => {
    if (event.button !== 0) return
    drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId }
    event.currentTarget.setPointerCapture(event.pointerId)
  }} onPointerMove={event => {
    const previous = drag.current
    if (!previous || previous.id !== event.pointerId) return
    setPan(position => ({ x: position.x + event.clientX - previous.x, y: position.y + event.clientY - previous.y }))
    drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId }
  }} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }} onLostPointerCapture={() => { drag.current = null }}>
    <div className="visualization-pan-surface" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${controls.zoom / 100})` }}>{children}</div>
  </div>
}
