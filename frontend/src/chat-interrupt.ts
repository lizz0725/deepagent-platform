export function interruptValue(interrupt: { metadata?: unknown; message?: string; reason?: string }): unknown {
  const metadata = record(interrupt.metadata)
  const langgraph = record(metadata.langgraph ?? metadata.langGraph)
  return langgraph.raw ?? langgraph.value ?? metadata.value ?? interrupt.message ?? interrupt.reason
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function isApproval(value: unknown): boolean {
  return Array.isArray(record(value).action_requests) && (record(value).action_requests as unknown[]).length > 0
}

export function questionDetails(value: unknown, message?: string) {
  const raw = record(value)
  const displayMessage = message === 'langgraph:interrupt' ? undefined : message
  const options = (Array.isArray(raw.options) ? raw.options : []).flatMap((option) => {
    if (typeof option === 'string') return [{ value: option, label: option, description: '' }]
    const item = record(option)
    const label = item.label ?? item.text ?? item.title ?? item.value ?? item.id
    const optionValue = item.value ?? item.id ?? label
    if (typeof label !== 'string' || !['string', 'number'].includes(typeof optionValue)) return []
    return [{ value: String(optionValue), label, description: typeof item.description === 'string' ? item.description : '' }]
  })
  return {
    question: typeof raw.question === 'string' ? raw.question : typeof raw.text === 'string' ? raw.text : displayMessage || (typeof value === 'string' && value !== 'langgraph:interrupt' ? value : '请选择或补充信息后继续'),
    options,
    multiple: raw.multiple === true,
    allowCustom: raw.allow_custom !== false || options.length === 0,
  }
}
