export type TextPart = { id: string | null; text: string }
export type TextContentState = { content: string; textParts?: TextPart[] }

// AG-UI buffers are per message ID, not per run. Updating one message must
// not replace the other messages already displayed in this response.
export function mergeTextMessage<T extends TextContentState>(state: T, id: string, text: string): T {
  const parts = state.textParts || (state.content ? [{ id: null, text: state.content }] : [])
  const found = parts.some(part => part.id === id)
  const textParts = found ? parts.map(part => part.id === id ? { id, text } : part) : [...parts, { id, text }]
  return { ...state, textParts, content: textParts.map(part => part.text).filter(Boolean).join('\n\n') }
}
