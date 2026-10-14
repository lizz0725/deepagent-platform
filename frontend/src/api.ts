export type Agent = {
  id: string; name: string; icon: string; description: string; status?: string; version?: number; model_id?: string; mcp_ids?: string[]; skill_ids?: string[]; config?: { mcp_ids?: string[]; skill_ids?: string[]; [key: string]: unknown }; updated_at?: string
}
export type Model = { id: string; provider: string; model_name: string; display_name: string; base_url?: string; api_key_ref?: string; has_api_key?: boolean; config: Record<string, unknown>; enabled: boolean }
export type Mcp = { id: string; name: string; description?: string; transport: string; endpoint?: string; command?: string; args: string[]; timeout_ms: number; headers: Record<string,string>; tools: Record<string, unknown>; enabled: boolean; health_status: string; last_error?: string }
export type Skill = { id: string; name: string; path: string; description: string; trigger: string; version: string; content_hash?: string; validation_status: string; enabled: boolean }
export type Conversation = { thread_id: string; title: string; agent_id: string; agent_version: number; runtime_key: string; updated_at: string }

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {})
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(path, { credentials: 'same-origin', ...options, headers })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const detail = Array.isArray(data.detail) ? data.detail.map((item: { msg: string }) => item.msg).join('；') : data.detail || '请求失败'
    throw new Error(detail)
  }
  return data as T
}

export async function streamResponse(path: string, body: Record<string, unknown>, onEvent: (event: any) => Promise<void> | void, signal?: AbortSignal) {
  const response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(body), signal })
  if (!response.ok || !response.body) throw new Error((await response.text()) || '流式请求失败')
  const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ''
  const consume = async (block: string) => {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
    if (data && data !== '[DONE]') await onEvent(JSON.parse(data))
  }
  while (true) {
    const { value, done } = await reader.read(); if (done) break
    buffer += decoder.decode(value, { stream: true })
    const blocks = buffer.split(/\r?\n\r?\n/); buffer = blocks.pop() || ''
    for (const block of blocks) await consume(block)
  }
  buffer += decoder.decode()
  if (buffer.trim()) await consume(buffer)
}

export async function streamChat(body: Record<string, unknown>, onEvent: (event: any) => Promise<void> | void) {
  return streamResponse('/api/chat', body, onEvent)
}
