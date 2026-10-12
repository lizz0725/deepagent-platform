import { useRef, useState, type Dispatch, type SetStateAction } from 'react'

/** Keep stream callbacks bound to their originating session, not the visible one. */
export function useChatSessions<T>(createState: () => T) {
  const sessions = useRef(new Map<string, T>())
  const activeKey = useRef<string>(crypto.randomUUID())
  const [, render] = useState(0)
  if (!sessions.current.has(activeKey.current)) sessions.current.set(activeKey.current, createState())
  const key = activeKey.current
  const state = sessions.current.get(key)!

  function setter<K extends keyof T>(field: K): Dispatch<SetStateAction<T[K]>> {
    // Capture the owner before an asynchronous run begins. Never use activeKey
    // here: another conversation may be visible by the time a token arrives.
    return value => {
      const previous = sessions.current.get(key)!
      if (!previous) return // A logout may have disposed this run's session.
      const next = typeof value === 'function'
        ? (value as (previous: T[K]) => T[K])(previous[field])
        : value
      sessions.current.set(key, { ...previous, [field]: next })
      if (activeKey.current === key) render(version => version + 1)
    }
  }

  function selectSession(id: string, initial?: T) {
    if (initial) sessions.current.set(id, initial)
    else if (!sessions.current.has(id)) sessions.current.set(id, createState())
    activeKey.current = id
    render(version => version + 1)
  }

  function resetSessions(dispose: (state: T) => void) {
    for (const session of sessions.current.values()) dispose(session)
    sessions.current.clear()
    activeKey.current = crypto.randomUUID()
    sessions.current.set(activeKey.current, createState())
    render(version => version + 1)
  }

  return { key, state, setter, selectSession, resetSessions, getSession: (id: string) => sessions.current.get(id) }
}
