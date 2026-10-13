import { Button, Tooltip } from 'antd'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

export type ChatTurnLocator = {
  index: number
  question: string
  answer: string
}

type ChatScrollAreaProps = {
  children: ReactNode
  sessionKey: string
  turns?: ChatTurnLocator[]
}

const excerpt = (value: string, fallback: string) => {
  const normalized = value.replace(/\s+/g, ' ').trim()
  if (!normalized) return fallback
  return normalized.length > 96 ? `${normalized.slice(0, 96)}...` : normalized
}

export function ChatScrollArea({ children, sessionKey, turns = [] }: ChatScrollAreaProps) {
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const lastTop = useRef(0)
  const followFrame = useRef<number | null>(null)
  const turnsRef = useRef(turns)
  const [activeTurn, setActiveTurn] = useState<number | null>(turns[0]?.index ?? null)
  turnsRef.current = turns

  const userMessageNodes = () => Array.from(content.current?.querySelectorAll<HTMLElement>('.message.user') || [])

  const syncUserMessageMarkers = () => {
    const currentTurns = turnsRef.current
    userMessageNodes().forEach((node, order) => {
      const turn = currentTurns[order]
      node.dataset.messageIndex = String(turn?.index ?? order)
    })
  }

  const updateActiveTurn = () => {
    const element = viewport.current
    const currentTurns = turnsRef.current
    if (!element || currentTurns.length === 0) {
      setActiveTurn(null)
      return
    }
    const nodes = userMessageNodes()
    if (nodes.length === 0) {
      setActiveTurn(currentTurns[0]?.index ?? null)
      return
    }
    const viewportRect = element.getBoundingClientRect()
    const anchorY = viewportRect.top + Math.min(element.clientHeight * 0.35, 260)
    let next = Number(nodes[0].dataset.messageIndex ?? currentTurns[0]?.index ?? 0)
    for (const node of nodes) {
      if (node.getBoundingClientRect().top <= anchorY) next = Number(node.dataset.messageIndex ?? next)
      else break
    }
    setActiveTurn((current) => (current === next ? current : next))
  }

  const followLatest = () => {
    if (followFrame.current !== null) cancelAnimationFrame(followFrame.current)
    followFrame.current = requestAnimationFrame(() => {
      followFrame.current = null
      if (!following.current) return
      const element = viewport.current
      if (!element) return
      const nextTop = Math.max(0, element.scrollHeight - element.clientHeight)
      if (Math.abs(element.scrollTop - nextTop) > 2) element.scrollTop = nextTop
      lastTop.current = element.scrollTop
      updateActiveTurn()
    })
  }

  const followLatestImmediately = () => {
    const element = viewport.current
    if (!element || !following.current) return
    element.scrollTop = element.scrollHeight
    lastTop.current = element.scrollTop
    updateActiveTurn()
  }

  const jumpToTurn = (turn: ChatTurnLocator) => {
    const element = viewport.current
    const target = content.current?.querySelector<HTMLElement>(`[data-message-index="${turn.index}"]`)
    if (!element || !target) return
    following.current = false
    const top = element.scrollTop + target.getBoundingClientRect().top - element.getBoundingClientRect().top - 28
    element.scrollTo({ top: Math.max(0, top), behavior: 'instant' })
    lastTop.current = element.scrollTop
    setActiveTurn(turn.index)
  }

  useLayoutEffect(() => {
    const element = viewport.current!
    const onScroll = () => {
      const atBottom = element.scrollHeight - element.clientHeight - element.scrollTop < 64
      if (atBottom) following.current = true
      else if (element.scrollTop < lastTop.current - 1) following.current = false
      lastTop.current = element.scrollTop
      updateActiveTurn()
    }
    const onWheel = (event: WheelEvent) => {
      // Record upward intent before ResizeObserver/MutationObserver can react
      // to the next streamed token and pull the viewport back to the bottom.
      if (event.deltaY < 0 && element.scrollTop > 0) following.current = false
    }
    let lastTouchY: number | null = null
    const onTouchStart = (event: TouchEvent) => { lastTouchY = event.touches[0]?.clientY ?? null }
    const onTouchMove = (event: TouchEvent) => {
      const nextY = event.touches[0]?.clientY
      if (lastTouchY !== null && nextY !== undefined && nextY > lastTouchY) following.current = false
      lastTouchY = nextY ?? null
    }
    const onTouchEnd = () => { lastTouchY = null }
    const observer = new ResizeObserver(() => {
      syncUserMessageMarkers()
      followLatest()
      updateActiveTurn()
    })
    observer.observe(content.current!)
    observer.observe(element)
    // Mermaid inserts SVG outside React's commit. Follow those insertions in
    // the same microtask, before the next resize notification or paint.
    const mutations = new MutationObserver(() => {
      syncUserMessageMarkers()
      followLatest()
      updateActiveTurn()
    })
    mutations.observe(content.current!, { childList: true, subtree: true, characterData: true })
    element.addEventListener('wheel', onWheel, { passive: true })
    element.addEventListener('touchstart', onTouchStart, { passive: true })
    element.addEventListener('touchmove', onTouchMove, { passive: true })
    element.addEventListener('touchend', onTouchEnd, { passive: true })
    element.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      if (followFrame.current !== null) cancelAnimationFrame(followFrame.current)
      observer.disconnect()
      mutations.disconnect()
      element.removeEventListener('wheel', onWheel)
      element.removeEventListener('touchstart', onTouchStart)
      element.removeEventListener('touchmove', onTouchMove)
      element.removeEventListener('touchend', onTouchEnd)
      element.removeEventListener('scroll', onScroll)
    }
  }, [])

  useLayoutEffect(() => {
    following.current = true
    // A queued scroll event from reading history must not cancel a new run's
    // follow state.
    lastTop.current = viewport.current?.scrollTop || 0
    // Position newly loaded history before the browser paints its first frame.
    const element = viewport.current
    if (element) { element.scrollTop = element.scrollHeight; lastTop.current = element.scrollTop }
    syncUserMessageMarkers()
    followLatestImmediately()
    updateActiveTurn()
  }, [sessionKey])
  useLayoutEffect(() => {
    syncUserMessageMarkers()
    followLatest()
    updateActiveTurn()
  }, [children, turns])

  return <div className="message-stack" ref={viewport}><div ref={content}>{children}</div>{turns.length > 0 && <nav className="chat-turn-rail" aria-label="对话快速定位">{turns.map((turn, order) => {
    const active = activeTurn === turn.index
    const title = <div className="chat-turn-tooltip"><strong>{excerpt(turn.question, `第 ${order + 1} 轮提问`)}</strong><span>{excerpt(turn.answer, '等待智能体回复')}</span></div>
    return <Tooltip key={turn.index} title={title} placement="left" mouseEnterDelay={0.25} color="#fff" classNames={{ root: 'chat-turn-tooltip-popup' }} styles={{ container: { color: '#526174', background: '#fff', border: '1px solid #dfe5ef', borderRadius: 10, boxShadow: '0 8px 24px rgb(38 52 77 / 14%)', padding: '12px 14px' } }}><Button type="text" className={`chat-turn-marker ${active ? 'active' : ''}`} aria-current={active ? 'true' : undefined} aria-label={`跳转到第 ${order + 1} 轮对话：${excerpt(turn.question, '空提问')}`} onClick={() => jumpToTurn(turn)}><span className="chat-turn-marker-line" /></Button></Tooltip>
  })}</nav>}</div>
}
