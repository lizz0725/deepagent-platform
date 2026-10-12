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
    // ResizeObserver runs before paint. Correct the scroll position here rather
    // than in the next animation frame, which would expose each diagram's
    // height change for one frame before jumping back to the bottom.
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
    element.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      mutations.disconnect()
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
    followLatest()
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
    return <Tooltip key={turn.index} title={title} placement="left" mouseEnterDelay={0.25}><Button type="text" className={`chat-turn-marker ${active ? 'active' : ''}`} aria-current={active ? 'true' : undefined} aria-label={`跳转到第 ${order + 1} 轮对话：${excerpt(turn.question, '空提问')}`} onClick={() => jumpToTurn(turn)}><span className="chat-turn-marker-line" /></Button></Tooltip>
  })}</nav>}</div>
}
