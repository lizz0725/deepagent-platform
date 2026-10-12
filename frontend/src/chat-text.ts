export type TextPart = { id: string | null; text: string }
export type TextContentState = { content: string; textParts?: TextPart[] }

export function conversationTurns(messages: { role: string; content: string }[]) {
  const turns: { index: number; question: string; answer: string }[] = []
  messages.forEach((message, index) => {
    if (message.role === 'user') turns.push({ index, question: message.content, answer: '' })
    else if (turns.length && message.content) {
      const turn = turns[turns.length - 1]
      turn.answer = [turn.answer, message.content].filter(Boolean).join('\n').slice(0, 600)
    }
  })
  return turns
}

// AG-UI buffers are per message ID, not per run. Updating one message must
// not replace the other messages already displayed in this response.
export function mergeTextMessage<T extends TextContentState>(state: T, id: string, text: string): T {
  const parts = state.textParts || (state.content ? [{ id: null, text: state.content }] : [])
  const found = parts.some(part => part.id === id)
  const textParts = found ? parts.map(part => part.id === id ? { id, text } : part) : [...parts, { id, text }]
  return { ...state, textParts, content: textParts.map(part => part.text).filter(Boolean).join('\n\n') }
}
