import { useLayoutEffect, useRef, type ReactNode } from 'react'

export function ChatScrollArea({ children, sessionKey }: { children: ReactNode; sessionKey: string }) {
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const lastTop = useRef(0)

  const followLatest = () => {
    const element = viewport.current
    if (!element || !following.current) return
    element.scrollTop = element.scrollHeight
    lastTop.current = element.scrollTop
  }

  useLayoutEffect(() => {
    const element = viewport.current!
    const onScroll = () => {
      const atBottom = element.scrollHeight - element.clientHeight - element.scrollTop < 64
      if (atBottom) following.current = true
      else if (element.scrollTop < lastTop.current - 1) following.current = false
      lastTop.current = element.scrollTop
    }
    // ResizeObserver runs before paint. Correct the scroll position here rather
    // than in the next animation frame, which would expose each diagram's
    // height change for one frame before jumping back to the bottom.
    const observer = new ResizeObserver(followLatest)
    observer.observe(content.current!)
    observer.observe(element)
    // Mermaid inserts SVG outside React's commit. Follow those insertions in
    // the same microtask, before the next resize notification or paint.
    const mutations = new MutationObserver(followLatest)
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
    followLatest()
  }, [sessionKey])
  useLayoutEffect(followLatest, [children])

  return <div className="message-stack" ref={viewport}><div ref={content}>{children}</div></div>
}
