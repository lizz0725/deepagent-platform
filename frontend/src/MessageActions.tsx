import { App, Button, Tooltip } from 'antd'
import { Copy } from 'lucide-react'

export function MessageActions({ content, createdAt }: { content: string; createdAt?: string | null }) {
  const { message } = App.useApp()
  const date = createdAt ? new Date(createdAt) : null
  const validDate = date && !Number.isNaN(date.getTime()) ? date : null
  const label = validDate ? new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(validDate) : '时间未记录'
  const copy = async () => {
    try { await navigator.clipboard.writeText(content); void message.success('已复制') }
    catch { void message.error('复制失败，请重试') }
  }
  return <div className="message-meta"><time dateTime={validDate ? createdAt! : undefined} title={validDate ? validDate.toLocaleString('zh-CN') : '这条历史消息没有记录发送时间'}>{label}</time><div className="message-actions"><Tooltip title="复制"><Button type="text" size="small" aria-label="复制消息" disabled={!content.trim()} icon={<Copy size={14} />} onClick={() => { void copy() }} /></Tooltip></div></div>
}
