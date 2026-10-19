import { useEffect, useMemo, useRef, useState } from 'react'
import { HttpAgent, type AgentSubscriber, type Message } from '@ag-ui/client'
import { Alert, App as AntApp, Button, Card, Checkbox, Collapse, Empty, Form, Input, Menu as AntMenu, Modal, Progress, Select, Statistic, Tag, Tooltip, Upload as AntUpload } from 'antd'
import type { RcFile } from 'antd/es/upload'
import { Bubble, Sender } from '@ant-design/x'
import { MarkdownContent } from './MarkdownContent'
import { AgentIcon, AgentIconPicker } from './AgentIcon'
import { ChatScrollArea } from './ChatScrollArea'
import { interruptValue, isApproval } from './chat-interrupt'
import { QuestionCard } from './QuestionCard'
import { MessageActions } from './MessageActions'
import { useChatSessions } from './useChatSessions'
import { conversationTurns, mergeTextMessage, type TextPart } from './chat-text'
import { ChartVisualization, MermaidDiagram } from './Visualizations'
import { Disclosure } from './Disclosure'
import {
  Activity, ArrowUpRight, Bot, Building2, Check, ChevronDown, CircleAlert, CircleHelp, Code2, Database,
  ExternalLink, FileCode2, FileSearch, Gauge, KeyRound, LayoutDashboard, LifeBuoy, LockKeyhole, LogOut,
  Menu, MessageSquare, Plus, RefreshCw, Save, Search, Send, Server, Settings2, ShieldCheck,
  Sparkles, Square, SquareTerminal, TestTube2, Trash2, Upload as UploadIcon, Users, WandSparkles, X, Zap,
} from 'lucide-react'
import { Agent, Conversation, Mcp, Model, Skill, api } from './api'

type Mode = 'chat' | 'admin'
type AdminTab = 'overview' | 'agents' | 'models' | 'mcp' | 'skills' | 'permissions' | 'users' | 'departments' | 'roles'
type ToolCallView = { id: string; name: string; args: string; result?: string; status: 'running' | 'complete' }
type SubagentView = { id: string; name: string; status: 'running' | 'complete' | 'error'; message?: string }
type InterruptView = { id?: string; value: unknown; message?: string; resolved?: boolean; decision?: 'approved' | 'rejected' }
type TurnInterrupt = InterruptView & { id: string; kind: 'approval' | 'question' }
type ActivityRef = { kind: 'tool' | 'approval' | 'question' | 'subagent'; id: string }
type ProcessActivity =
  | { kind: 'tool'; item: ToolCallView }
  | { kind: 'subagent'; item: SubagentView }
  | { kind: 'approval' | 'question'; item: TurnInterrupt }
type ChatMessage = { created_at?: string | null; textParts?: TextPart[]; role: 'user' | 'agent'; content: string; reasoning?: string; tool?: string; toolCalls?: ToolCallView[]; subagents?: SubagentView[]; interrupts?: TurnInterrupt[]; activityOrder?: ActivityRef[]; pending?: boolean; status?: string; approval?: InterruptView; question?: InterruptView }

const toolDefaults = ['ls', 'read_file', 'write_file', 'edit_file', 'delete', 'glob', 'grep', 'execute', 'task', 'ask_user', 'render_ui', 'project_status', 'add_numbers', 'move_file']

function defaultToolMode(tool: string) {
  if (tool === 'execute') return 'disabled'
  if (['write_file', 'edit_file', 'delete', 'move_file'].includes(tool)) return 'approval'
  return 'auto'
}

export function App() {
  const mode: Mode = window.location.pathname.startsWith('/admin') ? 'admin' : 'chat'
  return mode === 'admin' ? <AdminApp /> : <ChatAppAguiSdk />
}

function formatConversationTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '时间暂无记录'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date)
}

function Brand({ compact = false }: { compact?: boolean }) {
  return <div className={`brand ${compact ? 'compact' : ''}`}><div className="brand-mark"><Sparkles size={18} /></div><div><strong>Deep Agent</strong><span>Studio</span></div></div>
}

function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  const { message: messageApi } = AntApp.useApp()
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    let active = true
    const key = 'app-feedback'
    void messageApi.open({
      key,
      type: 'info',
      content: <span role="status" aria-live="polite">{message}<Button type="text" size="small" aria-label="关闭提示" onClick={() => { active = false; messageApi.destroy(key); onCloseRef.current() }} icon={<X size={15} />} /></span>,
      duration: 3,
      onClose: () => { if (active) onCloseRef.current() },
    })
    return () => { active = false; messageApi.destroy(key) }
  }, [message, messageApi])

  return null
}

function ConfirmDeleteModel({ model, onCancel, onDeleted, onToast }: { model: Model; onCancel: () => void; onDeleted: () => void; onToast: (message: string) => void }) {
  const [step, setStep] = useState<1 | 2>(1)
  const [typedName, setTypedName] = useState('')
  const [deleting, setDeleting] = useState(false)
  const canDelete = typedName.trim() === model.display_name
  const remove = async () => {
    if (!canDelete || deleting) return
    setDeleting(true)
    try {
      await api(`/api/admin/models/${model.id}`, { method: 'DELETE' })
      onDeleted()
      onToast(`模型「${model.display_name}」已删除`)
    } catch (error) {
      onToast((error as Error).message)
      onCancel()
    } finally {
      setDeleting(false)
    }
  }
  return <Modal open className="model-delete-modal" width={560} title={<div><div className="eyebrow">MODEL RESOURCE / DELETE</div><h2 id="model-delete-title">{step === 1 ? '确认删除模型？' : '最后确认'}</h2></div>} onCancel={onCancel} footer={null} maskClosable={!deleting} keyboard={!deleting} closable={!deleting}>{step === 1 ? <><div className="delete-resource-summary"><span className="provider-logo">{model.provider.slice(0, 2).toUpperCase()}</span><div><strong>{model.display_name}</strong><small>{model.provider} · {model.model_name}</small></div></div><div className="notice delete-warning"><CircleAlert size={16} /><span>此操作会永久删除这条模型资源及其加密保存的 API Key。已被当前智能体或历史版本引用时，系统会阻止删除，不会级联删除或改写会话配置。</span></div><div className="modal-footer"><Button className="ghost-button" onClick={onCancel}>取消</Button><Button danger className="danger-button" onClick={() => setStep(2)}>继续删除 <ArrowUpRight size={15} /></Button></div></> : <><p className="delete-confirm-copy">为避免误删，请输入模型显示名称 <strong>{model.display_name}</strong> 进行确认。</p><Form layout="vertical" className="admin-form"><Form.Item label="模型显示名称" htmlFor="model-delete-confirm-name" required><Input id="model-delete-confirm-name" autoFocus value={typedName} onChange={(event) => setTypedName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && canDelete) void remove() }} placeholder={model.display_name} /></Form.Item></Form><div className="modal-footer"><Button className="ghost-button" onClick={() => setStep(1)} disabled={deleting}>返回</Button><Button danger className="danger-button" onClick={remove} disabled={!canDelete || deleting}>{deleting ? '正在删除…' : '永久删除模型'}<Trash2 size={15} /></Button></div></>}</Modal>
}

function EmptyState({ icon: Icon, title, body, action }: { icon: any; title: string; body: string; action?: React.ReactNode }) {
  return <Empty className="empty-state" image={<div className="empty-icon"><Icon size={22} /></div>} description={<><h3>{title}</h3><p>{body}</p></>}>{action}</Empty>
}

function AuthGate({ admin, onSuccess }: { admin?: boolean; onSuccess: (user: any) => void }) {
  const [register, setRegister] = useState(false); const [username, setUsername] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const submit = async () => { setBusy(true); setError(''); try { const data = await api<any>(admin ? '/api/admin/login' : register ? '/api/register' : '/api/login', { method: 'POST', body: JSON.stringify({ username, password }) }); onSuccess(data) } catch (e) { setError((e as Error).message) } finally { setBusy(false) } }
  return <div className={`auth-shell ${admin ? 'auth-admin' : ''}`}><div className="auth-orbit orb-one" /><div className="auth-orbit orb-two" /><div className="auth-card"><Brand /><div className="eyebrow">{admin ? 'CONTROL PLANE' : 'CONVERSATION WORKSPACE'}</div><h1>{admin ? '进入智能体控制台' : register ? '创建你的工作区' : '欢迎回来'}</h1><p className="muted">{admin ? '管理模型、MCP、Skill 与可发布的智能体版本。' : '选择一个专家智能体，开始一段不会被中途切换的对话。'}</p><Form layout="vertical" className="admin-form" onFinish={submit}><Form.Item label="账号" htmlFor="auth-username" required><Input id="auth-username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="输入账号" autoComplete="username" /></Form.Item><Form.Item label="密码" htmlFor="auth-password" required><Input.Password id="auth-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 6 位" autoComplete={register ? 'new-password' : 'current-password'} /></Form.Item>{error && <Alert message={error} type="error" showIcon />}<Button htmlType="submit" type="primary" className="primary full" disabled={busy}>{busy ? '正在验证…' : admin ? '进入控制台' : register ? '创建并进入' : '登录工作区'}<ArrowUpRight size={16} /></Button></Form>{!admin && <Button type="text" className="text-button" onClick={() => setRegister(!register)}>{register ? '已有账号？返回登录' : '还没有账号？创建一个'}</Button>}</div></div>
}

function interruptText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (typeof record.question === 'string') return record.question
    if (typeof record.text === 'string') return record.text
    if (Array.isArray(record.action_requests) && record.action_requests.length) return '工具调用需要人工批准'
  }
  return '智能体暂停等待你的确认'
}

function shouldShowReasoning(message: ChatMessage): boolean {
  if (!message.reasoning?.trim()) return false
  return Boolean(
    message.toolCalls?.length ||
      message.subagents?.length ||
      message.content.trim().length > 160,
  )
}

function formatUiPayload(value: unknown) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value === 'string') return value
  try { return JSON.stringify(value, null, 2) } catch { return String(value) }
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function parseStructuredValue(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}

function uiSpec(value: unknown): { component: string; props: Record<string, unknown> } | null {
  const parsed = recordValue(parseStructuredValue(value))
  const ui = recordValue(parsed?.ui)
  if (!ui || typeof ui.component !== 'string') return null
  return { component: ui.component, props: recordValue(ui.props) || {} }
}

function toolArgs(parameters: unknown): Record<string, unknown> {
  return recordValue(parseStructuredValue(parameters)) || {}
}

function CardHeader({ icon: Icon, title, status }: { icon: any; title: string; status?: string }) {
  const running = status !== 'complete' && status !== 'error' && status !== 'failed'
  const failed = status === 'error' || status === 'failed'
  return <div className="structured-card-head"><span className="structured-card-icon"><Icon size={14} /></span><strong>{title}</strong><span className={`structured-card-status ${failed ? 'error' : running ? 'running' : ''}`}>{failed ? '失败' : running ? '执行中' : '已完成'}</span></div>
}

function StructuredCardFrame({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <Card className={`structured-card ${className}`} styles={{ body: { padding: 0 } }}>{children}</Card>
}

function ResourceCard({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <Card className={`resource-card ${className}`} styles={{ body: { padding: 0 } }}>{children}</Card>
}

function PanelCard({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <Card className={`panel-card ${className}`} styles={{ body: { padding: 0 } }}>{children}</Card>
}

function StatusTag({ className = '', children, color }: { className?: string; children: React.ReactNode; color?: string }) {
  return <Tag className={`state-badge ${className}`} color={color}>{children}</Tag>
}

function FormCard({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <Card className={`form-card ${className}`} styles={{ body: { padding: 0 } }}>{children}</Card>
}

function StickyCard({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <Card className={`sticky-card ${className}`} styles={{ body: { padding: 0 } }}>{children}</Card>
}

function StructuredToolCollapse({ className, title, path, status, children, icon: Icon = FileCode2 }: { className: string; title: string; path: string; status: string; children: React.ReactNode; icon?: typeof FileCode2 }) {
  const running = status !== 'complete' && status !== 'error' && status !== 'failed'
  const failed = status === 'error' || status === 'failed'
  const statusLabel = failed ? '失败' : running ? '执行中' : '已完成'
  const [activeKeys, setActiveKeys] = useState<string[]>(running ? ['tool'] : [])
  useEffect(() => setActiveKeys(running ? ['tool'] : []), [running])
  return <Collapse className={`structured-tool-collapse ${className}`} size="small" ghost expandIconPlacement="end"
    activeKey={activeKeys} onChange={keys => setActiveKeys(Array.isArray(keys) ? keys : [keys])}
    items={[{ key: 'tool', label: <div className="structured-card-head"><span className="structured-card-icon"><Icon size={14} /></span><div className="structured-tool-title"><strong>{title}</strong><span className="structured-card-path" title={path}>{path}</span></div><span className={`structured-card-status ${failed ? 'error' : running ? 'running' : ''}`}>{statusLabel}</span></div>, children: <div className="structured-tool-content">{children}</div> }]} />
}

function FileReadCard({ parameters, result, status }: { parameters: unknown; result?: unknown; status: string }) {
  const args = toolArgs(parameters)
  const path = String(args.file_path || args.path || '文件')
  return <StructuredToolCollapse className="file-read-card" title="读取文件" path={path} status={status} icon={FileSearch}>{result !== undefined && result !== null && result !== '' && <pre>{formatUiPayload(result)}</pre>}</StructuredToolCollapse>
}

function FileDiffCard({ name, parameters, result, status }: { name: string; parameters: unknown; result?: unknown; status: string }) {
  const args = toolArgs(parameters)
  const oldText = String(args.old_string ?? args.old_content ?? '')
  const newText = String(args.new_string ?? args.new_content ?? '')
  const path = String(args.file_path || args.path || '文件')
  return <StructuredToolCollapse className="file-diff-card" title={name === 'write_file' ? '写入文件' : '修改文件'} path={path} status={status}>{oldText || newText ? <div className="diff-preview"><div className="diff-line diff-removed"><span className="diff-marker">−</span><pre>{oldText || '（新增内容）'}</pre></div><div className="diff-line diff-added"><span className="diff-marker">+</span><pre>{newText || '（删除内容）'}</pre></div></div> : result !== undefined && result !== null && result !== '' && <pre>{formatUiPayload(result)}</pre>}</StructuredToolCollapse>
}

function ProgressCard({ name, status, parameters }: { name: string; status: string; parameters: unknown }) {
  const args = toolArgs(parameters)
  const label = String(args.label || args.message || `正在执行 ${name}`)
  return <StructuredCardFrame className="progress-card"><CardHeader icon={Gauge} title={label} status={status} /><Progress percent={status === 'complete' ? 100 : 42} status={status === 'complete' ? 'success' : 'active'} showInfo={false} /></StructuredCardFrame>
}

function ResultCard({ name, result, status }: { name: string; result?: unknown; status: string }) {
  return <StructuredCardFrame className="result-card"><CardHeader icon={Check} title={`${name} 结果`} status={status} />{result !== undefined && result !== null && result !== '' && <pre>{formatUiPayload(result)}</pre>}</StructuredCardFrame>
}

function ErrorCard({ name, result }: { name: string; result?: unknown }) {
  return <StructuredCardFrame className="error-card"><CardHeader icon={CircleAlert} title={`${name} 执行失败`} status="error" /><pre>{formatUiPayload(result) || '工具执行失败。'}</pre><span className="structured-card-hint">可以直接在输入框重新描述任务，智能体会重新发起执行。</span></StructuredCardFrame>
}

function SummaryCard({ result, parameters }: { result?: unknown; parameters?: unknown }) {
  return <StructuredCardFrame className="summary-card"><CardHeader icon={Sparkles} title="上下文已压缩" status="complete" /><p>{formatUiPayload(result || parameters) || '已保留关键上下文，继续执行。'}</p></StructuredCardFrame>
}

function RegisteredUiCard({ component, props }: { component: string; props: Record<string, unknown> }) {
  const key = component.toLowerCase().replace(/[-_\s]/g, '')
  const status = String(props.status || 'complete')
  const parameters = props.parameters || props.args
  const result = props.result || props.content || props.data
  if (key === 'chartcard' || key === 'chart') return <ChartVisualization value={props.spec ?? props} />
  if (key === 'mermaidcard' || key === 'mermaid') return <MermaidDiagram code={String(props.code ?? props.content ?? '')} />
  if (key === 'filereadcard' || key === 'fileread') return <FileReadCard parameters={parameters} result={result} status={status} />
  if (key === 'filediffcard' || key === 'filediff') return <FileDiffCard name={String(props.name || 'edit_file')} parameters={parameters} result={result} status={status} />
  if (key === 'progresscard' || key === 'progress') return <ProgressCard name={String(props.name || '任务')} status={status} parameters={parameters} />
  if (key === 'resultcard' || key === 'result') return <ResultCard name={String(props.name || '任务')} result={result} status={status} />
  if (key === 'errorcard' || key === 'error') return <ErrorCard name={String(props.name || '任务')} result={result} />
  if (key === 'summarycard' || key === 'summary') return <SummaryCard result={result} parameters={parameters} />
  return null
}

function ToolCallCard({ name, status, parameters, result }: { name: string; status: string; parameters: unknown; result?: unknown }) {
  const statusLabel = status === 'complete' ? '已完成' : status === 'error' || status === 'failed' ? '失败' : '执行中'
  const formattedParameters = formatUiPayload(parameters)
  const formattedResult = result !== undefined && result !== null && result !== '' ? formatUiPayload(result) : ''
  return <Collapse className={`tool-call-row ${status !== 'complete' ? 'running' : ''}`} size="small" ghost expandIconPlacement="end" items={[{ key: 'tool', label: <div className="tool-call-head"><Activity size={13} /><strong>{name}</strong><span>{statusLabel}</span></div>, children: <div className="tool-call-details">{formattedParameters && <section className="tool-call-detail"><span>调用参数</span><pre>{formattedParameters}</pre></section>}{formattedResult && <section className="tool-call-detail"><span>查看结果</span><pre>{formattedResult}</pre></section>}</div> }]} />
}

function RegisteredToolCard({ name, status, parameters, result }: { name: string; status: string; parameters: unknown; result?: unknown }) {
  const spec = uiSpec(result)
  if (spec) return <RegisteredUiCard component={spec.component} props={spec.props} />
  if (status === 'error' || status === 'failed') return <ErrorCard name={name} result={result} />
  if (name === 'read_file') return <FileReadCard parameters={parameters} result={result} status={status} />
  if (name === 'edit_file' || name === 'write_file') return <FileDiffCard name={name} parameters={parameters} result={result} status={status} />
  if (name === 'summary' || name === 'summarize_context') return <SummaryCard result={result} parameters={parameters} />
  if (name === 'progress' || name === 'report_progress') return <ProgressCard name={name} status={status} parameters={parameters} />
  if (name === 'project_status' || name === 'add_numbers') return <ResultCard name={name} result={result} status={status} />
  return <ToolCallCard name={name} status={status} parameters={parameters} result={result} />
}

function MessageProcess({ message, index, busy, onResumeApproval, onResumeQuestion }: {
  message: ChatMessage; index: number; busy: boolean
  onResumeApproval: (index: number, interruptId: string, approved: boolean) => void
  onResumeQuestion: (index: number, interruptId: string, response: { selected: string | string[]; custom?: string }) => void
}) {
  const tools = message.toolCalls || []
  const subagents = message.subagents || []
  const interrupts = message.interrupts || [
    ...(message.approval ? [{ ...message.approval, id: message.approval.id || 'legacy-approval', kind: 'approval' as const }] : []),
    ...(message.question ? [{ ...message.question, id: message.question.id || 'legacy-question', kind: 'question' as const }] : []),
  ]
  const active = Boolean(message.pending || message.status === 'waiting')
  const actionableInterrupts = interrupts.filter(item => !item.resolved)
  const actionableIds = new Set(actionableInterrupts.map(item => item.id))
  const recordedInterrupts = interrupts.filter(item => !actionableIds.has(item.id))
  const [open, setOpen] = useState(active)
  useEffect(() => setOpen(active), [active])
  const showReasoning = shouldShowReasoning(message)
  const hasProcess = showReasoning || tools.length > 0 || subagents.length > 0 || recordedInterrupts.length > 0
  if (!hasProcess && actionableInterrupts.length === 0) return null
  const count = tools.length + subagents.length + recordedInterrupts.length
  const label = count ? `${active ? '执行中' : '过程记录'} · ${count} 项` : '模型分析记录'
  const activities: ProcessActivity[] = message.activityOrder?.length
    ? message.activityOrder.flatMap<ProcessActivity>(ref => {
      if (ref.kind === 'tool') { const item = tools.find(tool => tool.id === ref.id); return item ? [{ kind: 'tool' as const, item }] : [] }
      if (ref.kind === 'subagent') { const item = subagents.find(agent => agent.id === ref.id); return item ? [{ kind: 'subagent' as const, item }] : [] }
      const item = recordedInterrupts.find(interrupt => interrupt.id === ref.id)
      return item ? [{ kind: item.kind, item }] : []
    })
    : [
      ...tools.map(item => ({ kind: 'tool' as const, item })),
      ...subagents.map(item => ({ kind: 'subagent' as const, item })),
      ...recordedInterrupts.map(item => ({ kind: item.kind, item })),
    ]
  return <>
    {hasProcess && <Collapse className="message-process" size="small" ghost activeKey={open ? ['process'] : []} onChange={keys => setOpen(Array.isArray(keys) ? keys.length > 0 : Boolean(keys))}
    items={[{ key: 'process', label, children: <div className="message-process-content">
      {showReasoning && <div className="activity-reasoning"><span>模型分析</span><MarkdownContent content={message.reasoning || ''} visualizations={false} /></div>}
      {activities.map(({ kind, item }) => {
        if (kind === 'tool') return <RegisteredToolCard key={item.id} name={item.name} status={item.status} parameters={item.args} result={item.result} />
        if (kind === 'subagent') return <div className={`tool-call-row subagent-row ${item.status}`} key={item.id}><div className="tool-call-head"><Bot size={13} /><strong>子智能体 · {item.name}</strong><span>{item.status === 'running' ? '执行中' : item.status === 'error' ? '失败' : '已完成'}</span></div>{item.message && <pre>{item.message}</pre>}</div>
        if (kind === 'approval') return <Card className="interrupt-card interrupt-record" key={item.id} styles={{ body: { padding: 0 } }}><div className="interrupt-record-main"><strong>人工审核</strong><span>{interruptText(item.value)}</span></div><span className={`interrupt-resolved ${item.decision === 'approved' ? 'approved' : item.decision === 'rejected' ? 'rejected' : ''}`}>{item.decision === 'approved' ? '已批准' : item.decision === 'rejected' ? '已拒绝' : '已提交决定'}</span></Card>
        return <QuestionCard key={item.id} value={item.value} message={item.message} resolved={item.resolved} busy={busy || message.status !== 'waiting'} onAnswer={answer => onResumeQuestion(index, item.id, answer)} />
      })}
    </div> }]} />}
    {actionableInterrupts.map(item => item.kind === 'approval'
      ? <Card className="interrupt-card interrupt-action-required" key={item.id} role="alert" styles={{ body: { padding: 0 } }}>
          <div><strong>需要你审核</strong><span>{interruptText(item.value)}</span></div>
          {message.status !== 'waiting' && <span className="interrupt-waiting-hint">{busy ? '智能体仍在运行，审核操作将在暂停后启用。' : '此审核请求已无法继续，请重新发起操作。'}</span>}
          <div className="interrupt-actions"><Button className="ghost-button" disabled={busy || message.status !== 'waiting'} onClick={() => onResumeApproval(index, item.id, false)}>拒绝</Button><Button type="primary" className="primary" disabled={busy || message.status !== 'waiting'} onClick={() => onResumeApproval(index, item.id, true)}><Check size={14} />批准</Button></div>
        </Card>
      : <QuestionCard key={item.id} value={item.value} message={item.message} resolved={item.resolved} busy={busy || message.status !== 'waiting'} onAnswer={answer => onResumeQuestion(index, item.id, answer)} />)}
  </>
}

function ChatAppAguiSdk() {
  const HISTORY_PREVIEW_COUNT = 8
  const [user, setUser] = useState<any | null>(null)
  const [agents, setAgents] = useState<Agent[]>([])
  const [conversations, setConversations] = useState<Conversation[]>([])
  const sessions = useChatSessions(() => ({
    current: null as Conversation | null,
    draftAgent: null as Agent | null,
    messages: [] as ChatMessage[],
    input: '', busy: false,
    runStatus: 'idle' as 'idle' | 'running' | 'waiting' | 'completed' | 'error' | 'cancelled',
    runStep: '', error: '', hasRun: false,
    agentRef: { current: null as HttpAgent | null },
    abortRef: { current: null as AbortController | null },
    pendingThreadRef: { current: null as string | null },
  }))
  const { current, draftAgent, messages, input, busy, runStatus, runStep, error, agentRef, abortRef, pendingThreadRef } = sessions.state
  const setCurrent = sessions.setter('current')
  const setDraftAgent = sessions.setter('draftAgent')
  const setMessages = sessions.setter('messages')
  const setInput = sessions.setter('input')
  const setBusy = sessions.setter('busy')
  const setRunStatus = sessions.setter('runStatus')
  const setRunStep = sessions.setter('runStep')
  const setError = sessions.setter('error')
  const [picker, setPicker] = useState(false)
  const [selected, setSelected] = useState<Agent | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [showHistory, setShowHistory] = useState(true)
  const [showAllConversations, setShowAllConversations] = useState(false)
  const historyRequest = useRef(0)
  const [historyLoading, setHistoryLoading] = useState<string | null>(null)

  useEffect(() => { api<any>('/api/me').then(setUser).catch(() => setUser(null)) }, [])
  useEffect(() => {
    if (!user) return
    Promise.all([api<{ items: Agent[] }>('/api/agents'), api<Conversation[]>('/api/conversations')])
      .then(([a, c]) => { setAgents(a.items); setConversations(c) })
      .catch((e) => setError(e.message))
  }, [user])

  const currentAgent = useMemo(() => agents.find((agent) => agent.id === current?.agent_id) || draftAgent || selected, [agents, current, draftAgent, selected])
  const updateMessage = (index: number, update: (message: ChatMessage) => ChatMessage) => setMessages((items) => items.map((item, itemIndex) => itemIndex === index ? update(item) : item))
  const finishRun = () => api<Conversation[]>('/api/conversations').then(setConversations).catch(() => undefined)

  const createAgent = (threadId: string, history: ChatMessage[] = []) => new HttpAgent({
    url: '/api/agui',
    threadId,
    initialMessages: history
      .filter((message) => message.content)
      .map((message, index) => ({ id: `history-${threadId}-${index}`, role: message.role === 'user' ? 'user' : 'assistant', content: message.content } as Message)),
    fetch: (url, requestInit) => fetch(url, { ...requestInit, credentials: 'same-origin' }),
  })

  const bindThread = async (threadId?: string) => {
    if (!current && threadId) {
      try {
        const data = await api<{ conversation: Conversation; messages: ChatMessage[] }>(`/api/conversations/${threadId}/messages`)
        setCurrent(data.conversation)
        setDraftAgent(null)
        pendingThreadRef.current = threadId
        setConversations(items => items.some(item => item.thread_id === threadId) ? items : [data.conversation, ...items])
      } catch (e) { setError((e as Error).message) }
    }
  }

  const formatResult = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value, null, 2)

  const runAgent = async (agent: HttpAgent, index: number, controller: AbortController, parameters: Record<string, unknown>) => {
    const subscriber: AgentSubscriber = {
      onRunStartedEvent: async ({ event }) => {
        setRunStatus('running')
        setRunStep('正在连接智能体…')
        await bindThread(event.threadId)
      },
      onStepStartedEvent: ({ event }) => {
        setRunStep(event.stepName || '正在执行步骤…')
        updateMessage(index, (item) => ({ ...item, pending: true, status: 'working' }))
      },
      onTextMessageStartEvent: () => {
        setRunStep('正在组织回答…')
        updateMessage(index, (item) => ({ ...item, pending: true, status: 'responding' }))
      },
      onTextMessageContentEvent: ({ event, textMessageBuffer }) => {
        updateMessage(index, (item) => ({ ...mergeTextMessage(item, event.messageId, `${textMessageBuffer}${event.delta}`), pending: true, status: 'responding' }))
      },
      onTextMessageEndEvent: ({ event, textMessageBuffer }) => {
        updateMessage(index, (item) => ({ ...mergeTextMessage(item, event.messageId, textMessageBuffer), pending: true, status: 'responding' }))
      },
      onReasoningMessageContentEvent: ({ event, reasoningMessageBuffer }) => {
        updateMessage(index, (item) => ({ ...item, reasoning: `${reasoningMessageBuffer}${event.delta}`, pending: true }))
      },
      onToolCallStartEvent: ({ event }) => {
        const toolId = event.toolCallId
        const name = event.toolCallName || '工具调用'
        updateMessage(index, (item) => {
          const tools = item.toolCalls || []
          if (tools.some((tool) => tool.id === toolId)) return { ...item, pending: true, status: 'tool' }
          return { ...item, pending: true, status: 'tool', tool: name, toolCalls: [...tools, { id: toolId, name, args: '', status: 'running' }], activityOrder: [...(item.activityOrder || []), { kind: 'tool', id: toolId }] }
        })
        setRunStep(`正在调用 ${name}…`)
      },
      onToolCallArgsEvent: ({ event, toolCallBuffer }) => {
        updateMessage(index, (item) => ({ ...item, toolCalls: (item.toolCalls || []).map((tool) => tool.id === event.toolCallId ? { ...tool, args: `${toolCallBuffer}${event.delta}` } : tool) }))
      },
      onToolCallEndEvent: ({ event }) => {
        updateMessage(index, (item) => ({ ...item, toolCalls: (item.toolCalls || []).map((tool) => tool.id === event.toolCallId ? { ...tool, status: 'complete' } : tool) }))
      },
      onToolCallResultEvent: ({ event }) => {
        // A resumed tool can belong to the response before the interrupt.
        setMessages((items) => items.map((item) => item.toolCalls?.some((tool) => tool.id === event.toolCallId) ? { ...item, toolCalls: item.toolCalls.map((tool) => tool.id === event.toolCallId ? { ...tool, result: formatResult(event.content), status: 'complete' } : tool) } : item))
      },
      onSubagentStartedEvent: ({ event }) => {
        updateMessage(index, (item) => {
          const subagents = item.subagents || []
          if (subagents.some((subagent) => subagent.id === event.subagentRunId)) return item
          return { ...item, pending: true, status: 'subagent', subagents: [...subagents, { id: event.subagentRunId, name: event.name, status: 'running' }], activityOrder: [...(item.activityOrder || []), { kind: 'subagent', id: event.subagentRunId }] }
        })
        setRunStep(`正在运行子智能体 ${event.name}…`)
      },
      onSubagentFinishedEvent: ({ event }) => {
        updateMessage(index, (item) => ({ ...item, subagents: (item.subagents || []).map((subagent) => subagent.id === event.subagentRunId ? { ...subagent, status: 'complete' } : subagent) }))
      },
      onSubagentErrorEvent: ({ event }) => {
        updateMessage(index, (item) => ({ ...item, subagents: (item.subagents || []).map((subagent) => subagent.id === event.subagentRunId ? { ...subagent, status: 'error', message: event.message } : subagent) }))
      },
      onRunFinishedEvent: async (params) => {
        if (params.outcome === 'interrupt') {
          const interrupt = params.interrupts[0]
          if (!interrupt) return
          const value = interruptValue(interrupt)
          const view = { id: interrupt.id || crypto.randomUUID(), value, message: interrupt.message || interrupt.reason, resolved: false }
          const isQuestion = !isApproval(value)
          const kind = isQuestion ? 'question' : 'approval'
          updateMessage(index, (item) => ({ ...item, pending: false, status: 'waiting', interrupts: [...(item.interrupts || []), { ...view, kind }], activityOrder: [...(item.activityOrder || []), { kind, id: view.id }], ...(isQuestion ? { question: view, approval: undefined } : { approval: view, question: undefined }) }))
          setRunStatus('waiting')
          setRunStep('等待你的操作')
          return
        }
        if (params.outcome === 'cancelled') {
          updateMessage(index, (item) => ({ ...item, pending: false, status: 'cancelled' }))
          setRunStatus('cancelled')
          setRunStep('已停止')
          return
        }
        updateMessage(index, (item) => ({ ...item, pending: false, status: 'completed' }))
        setRunStatus('completed')
        setRunStep('已完成')
        await bindThread(params.event.threadId)
      },
      onRunErrorEvent: ({ event }) => {
        setRunStatus('error')
        setRunStep('运行失败')
        updateMessage(index, (item) => ({ ...item, pending: false, status: 'error', content: item.content || `请求失败：${event.message}` }))
      },
      onCustomEvent: ({ event }) => {
        const legacy = event as any
        if (legacy.name !== 'on_interrupt') return
        const value = legacy.value
        const view = { id: legacy.interruptId || `legacy-${Date.now()}`, value, resolved: false }
        const kind = isApproval(value) ? 'approval' : 'question'
        updateMessage(index, (item) => ({ ...item, pending: false, status: 'waiting', interrupts: [...(item.interrupts || []), { ...view, kind }], activityOrder: [...(item.activityOrder || []), { kind, id: view.id }], ...(kind === 'approval' ? { approval: view, question: undefined } : { question: view, approval: undefined }) }))
        setRunStatus('waiting')
        setRunStep('等待你的操作')
      },
    }
    await agent.runAgent({ ...parameters, abortController: controller }, subscriber)
  }

  const newChat = () => {
    historyRequest.current += 1
    setHistoryLoading(null)
    sessions.selectSession(crypto.randomUUID())
    setSelected(null); setPicker(true)
  }

  const loadConversation = async (conversation: Conversation) => {
    const request = ++historyRequest.current
    if (current?.thread_id === conversation.thread_id) { setHistoryLoading(null); return }
    const cached = sessions.getSession(conversation.thread_id)
    if (cached?.hasRun) {
      sessions.selectSession(conversation.thread_id)
      setSelected(agents.find(a => a.id === conversation.agent_id) || null)
      setHistoryLoading(null)
      return
    }
    setHistoryLoading(conversation.thread_id)
    try {
      const data = await api<{ conversation: Conversation; messages: ChatMessage[] }>(`/api/conversations/${conversation.thread_id}/messages`)
      if (request !== historyRequest.current) return
      // Switch the whole view atomically. The previous session's stream keeps
      // writing to its own state while this history request is in flight.
      sessions.selectSession(conversation.thread_id, {
        current: data.conversation, draftAgent: null, messages: data.messages,
        input: '', busy: false, runStatus: 'idle', runStep: '', error: '', hasRun: false,
        agentRef: { current: createAgent(conversation.thread_id, data.messages) },
        abortRef: { current: null }, pendingThreadRef: { current: conversation.thread_id },
      })
      setSelected(agents.find(a => a.id === data.conversation.agent_id) || null)
    } catch (e) { if (request === historyRequest.current) setError((e as Error).message) }
    finally { if (request === historyRequest.current) setHistoryLoading(null) }
  }

  const chooseAgent = () => { if (!selected) return; agentRef.current = null; setDraftAgent(selected); setMessages([]); pendingThreadRef.current = null; setPicker(false); setError('') }
  const refreshAgent = async () => { if (!currentAgent) return; setRefreshing(true); try { const result = await api<{ version: number }>(`/api/agents/${currentAgent.id}/refresh`, { method: 'POST' }); setError(`已刷新 ${currentAgent.name} 的运行时缓存，当前版本 v${result.version}；已开始的会话仍保持原版本。`) } catch (e) { setError((e as Error).message) } finally { setRefreshing(false) } }

  const send = async () => {
    const text = input.trim(); if (!text || busy || historyLoading || !currentAgent) return
    const assistantIndex = messages.length + 1
    const threadId = current?.thread_id || pendingThreadRef.current || sessions.key
    pendingThreadRef.current = threadId
    const agent = agentRef.current || createAgent(threadId)
    agentRef.current = agent
    const controller = new AbortController(); abortRef.current = controller
    const agentId = current?.agent_id || currentAgent.id
    const createdAt = new Date().toISOString()
    agent.addMessage({ id: crypto.randomUUID(), role: 'user', content: text, metadata: { created_at: createdAt } })
    sessions.setter('hasRun')(true)
    setInput(''); setBusy(true); setRunStatus('running'); setRunStep('准备运行…')
    setMessages((items) => [...items, { role: 'user', content: text, created_at: createdAt }, { role: 'agent', content: '', created_at: createdAt, pending: true, status: 'working' }])
    try {
      await runAgent(agent, assistantIndex, controller, { runId: crypto.randomUUID(), forwardedProps: { agent_id: agentId } })
    } catch (e) {
      if (!controller.signal.aborted) { setRunStatus('error'); setRunStep('运行失败'); setError((e as Error).message); updateMessage(assistantIndex, (item) => ({ ...item, content: item.content || `请求失败：${(e as Error).message}`, pending: false, status: 'error' })) }
    } finally { if (abortRef.current === controller) { abortRef.current = null; setBusy(false) }; finishRun() }
  }

  const stopRun = () => {
    agentRef.current?.abortRun()
    abortRef.current?.abort(); abortRef.current = null; setBusy(false); setRunStatus('cancelled'); setRunStep('已停止')
    setMessages((items) => items.map((item) => item.pending ? { ...item, pending: false, status: 'cancelled' } : item))
  }

  const resume = async (index: number, entry: Record<string, unknown>) => {
    const threadId = current?.thread_id || pendingThreadRef.current
    if (!threadId || busy || !agentRef.current) return
    // Keep resumed work in the same assistant turn as the interrupt that paused it.
    const continuationIndex = index
    sessions.setter('hasRun')(true)
    const controller = new AbortController(); abortRef.current = controller; setBusy(true); setRunStatus('running'); setRunStep('正在提交恢复信息…')
    const decision = (entry.payload as { decisions?: { type?: string }[] } | undefined)?.decisions?.[0]?.type
    setMessages((items) => items.map((item, itemIndex) => {
      if (itemIndex !== index) return item
      const decisionState = { resolved: true, decision: decision === 'approve' ? 'approved' as const : decision === 'reject' ? 'rejected' as const : undefined }
      return { ...item, pending: true, status: 'working', interrupts: (item.interrupts || []).map(interrupt => interrupt.id === entry.interruptId ? { ...interrupt, ...decisionState } : interrupt), approval: item.approval?.id === entry.interruptId ? { ...item.approval, ...decisionState } as InterruptView : item.approval, question: item.question?.id === entry.interruptId ? { ...item.question, resolved: true } as InterruptView : item.question }
    }))
    try { await runAgent(agentRef.current, continuationIndex, controller, { runId: crypto.randomUUID(), resume: [entry], forwardedProps: { agent_id: current?.agent_id || currentAgent?.id } }) }
    catch (e) { if (!controller.signal.aborted) { setRunStatus('error'); setError((e as Error).message); updateMessage(continuationIndex, (item) => ({ ...item, pending: false, status: 'error', content: item.content || `请求失败：${(e as Error).message}` })) } }
    finally { if (abortRef.current === controller) { abortRef.current = null; setBusy(false) }; finishRun() }
  }

  const resumeApproval = (index: number, interruptId: string, approved: boolean) => {
    if (!interruptId) return
    return resume(index, { interruptId, status: 'resolved', payload: { decisions: [{ type: approved ? 'approve' : 'reject' }] } })
  }

  const resumeQuestion = (index: number, interruptId: string, response: { selected: string | string[]; custom?: string }) => {
    if (!interruptId) return
    return resume(index, { interruptId, status: 'resolved', payload: response })
  }

  if (!user) return <AuthGate onSuccess={setUser} />
  const visibleConversations = showAllConversations ? conversations : (() => { const preview = conversations.slice(0, HISTORY_PREVIEW_COUNT); if (current && !preview.some((conversation) => conversation.thread_id === current.thread_id)) return [...preview, current]; return preview })()
  const hasHiddenConversations = conversations.length > HISTORY_PREVIEW_COUNT
  return <div className="app-shell chat-shell premium-light"><aside className={`sidebar ${showHistory ? '' : 'collapsed'}`}><div className="sidebar-top"><Brand compact /><Button type="text" className="icon-button hide-desktop" onClick={() => setShowHistory(!showHistory)}><Menu size={17} /></Button></div><Button type="primary" className="new-chat primary" onClick={newChat}><Plus size={17} />新建聊天</Button><div className="sidebar-label">最近对话 <span>{conversations.length}</span></div><div className={`conversation-list ${showAllConversations ? 'expanded' : ''}`}>{visibleConversations.map((conversation) => <Tooltip key={conversation.thread_id} classNames={{ container: "conversation-time-tooltip" }} styles={{ container: { minHeight: 0, padding: "7px 10px", color: "#59677d", background: "#fff", border: "1px solid #dfe5ef", borderRadius: 8, boxShadow: "0 5px 16px rgb(38 52 77 / 12%)", fontSize: 12, lineHeight: 1.5, whiteSpace: "nowrap" },  }} title={`最近活动：${formatConversationTime(conversation.updated_at)}`} placement="right" arrow={false} mouseEnterDelay={0.25}><Button type="text" className={`conversation-row ${(historyLoading || current?.thread_id) === conversation.thread_id ? 'active' : ''}`} onClick={() => loadConversation(conversation)}><MessageSquare size={15} /><span>{conversation.title}</span><small>{sessions.getSession(conversation.thread_id)?.busy ? '生成中' : `v${conversation.agent_version}`}</small></Button></Tooltip>)}</div>{hasHiddenConversations && <Button type="text" className={`history-toggle ${showAllConversations ? 'expanded' : ''}`} htmlType="button" onClick={() => setShowAllConversations((expanded) => !expanded)}>{showAllConversations ? '收起历史会话' : `查看其余 ${conversations.length - visibleConversations.length} 个会话`}<ChevronDown size={14} /></Button>}<div className="sidebar-bottom"><div className="user-chip"><div className="avatar">{user.username?.slice(0, 1).toUpperCase()}</div><div><strong>{user.username}</strong><span>个人工作区</span></div><Button type="text" className="icon-button" onClick={async () => { await api('/api/logout', { method: 'POST' }); sessions.resetSessions(session => session.abortRef.current?.abort()); setUser(null) }}><LogOut size={15} /></Button></div></div></aside><main className="chat-main"><header className="topbar"><div className="mobile-brand"><Brand compact /></div><div className="chat-context">{current || draftAgent ? <><div className="context-agent"><AgentIcon value={currentAgent?.icon} /></div><div><strong>{currentAgent?.name || '智能体会话'}</strong><span><LockKeyhole size={12} />{current ? `会话已锁定 · v${current.agent_version}` : '已选择 · 发送第一条消息后锁定'}</span></div></> : <div><strong>开始一段新对话</strong><span>先选择智能体，再发送第一条消息</span></div>}</div><div className="top-actions">{current && <Button className="ghost-button" onClick={refreshAgent} disabled={refreshing}><RefreshCw size={15} className={refreshing ? 'spin' : ''} />刷新运行时</Button>}<Button type="text" className="icon-button hide-mobile" onClick={() => setShowHistory(!showHistory)}><Menu size={17} /></Button></div></header><section className="chat-canvas" aria-busy={Boolean(historyLoading)}>{historyLoading && <div className="history-loading" role="status">正在加载历史会话…</div>}{!current && !draftAgent ? <EmptyState icon={Bot} title="选择一个智能体开始" body="每个会话会固定使用所选智能体的配置版本，确保上下文与工具权限稳定。" action={<Button type="primary" className="primary" onClick={() => setPicker(true)}><WandSparkles size={16} />选择智能体</Button>} /> : <ChatScrollArea turns={conversationTurns(messages)} sessionKey={`${current?.thread_id || draftAgent?.id || 'draft'}-${messages.filter(message => message.role === 'user').length}`}>{messages.length === 0 && <div className="welcome-card"><div className="welcome-orb"><Sparkles size={25} /></div><div><div className="eyebrow">AGENT READY · {current?.runtime_key || 'WAITING FOR FIRST MESSAGE'}</div><h2>你好，我是 {currentAgent?.name || '你的智能体'}</h2><p>{current ? '我会在这个会话中持续使用同一份配置。你可以直接描述目标，也可以让我先规划。' : '已选择智能体；发送第一条消息后，系统会创建并锁定本次会话。'}</p></div></div>}{messages.map((message, index) => <div className={`message ${message.role}`} data-message-index={index} key={`${current?.thread_id || 'draft'}-${index}`}><div className="message-avatar">{message.role === 'user' ? user.username?.slice(0, 1).toUpperCase() : <AgentIcon value={currentAgent?.icon} />}</div><div className="message-body"><MessageProcess message={message} index={index} busy={busy} onResumeApproval={resumeApproval} onResumeQuestion={resumeQuestion} /><Bubble className="message-bubble" content={message.content} typing={false} variant="borderless" contentRender={() => <div className="message-text">{message.content ? <MarkdownContent content={message.content} pending={message.pending} visualizations={message.role === 'agent'} /> : message.pending ? <span className="typing"><i /><i /><i /></span> : ''}</div>} />{message.pending && <div className="agent-progress"><span className="progress-dot" />{message.status === 'tool' ? '正在执行工具…' : message.status === 'subagent' ? '正在运行子智能体…' : runStep || '正在处理…'}</div>}<MessageActions content={message.content} createdAt={message.created_at} /></div></div>)}</ChatScrollArea>}</section>{(current || draftAgent) && <div className="composer"><div className="composer-lock"><LockKeyhole size={13} />{current ? `${currentAgent?.name || '智能体'} · 配置 v${current.agent_version} · 不可切换` : `${currentAgent?.name || '智能体'} · 发送首条消息后锁定`}</div><Sender className="composer-sender" value={input} onChange={setInput} onSubmit={() => { void send() }} onCancel={stopRun} loading={busy} disabled={Boolean(historyLoading)} readOnly={busy} placeholder="告诉智能体你想完成什么…" autoSize={{ minRows: 1, maxRows: 6 }} suffix={(_, { components: { SendButton, LoadingButton } }) => busy ? <LoadingButton className="send-button stop-button" aria-label="停止生成" disabled={Boolean(historyLoading)} icon={<Square size={16} />} /> : <SendButton className="send-button" aria-label="发送消息" disabled={Boolean(historyLoading) || !input.trim()} icon={<Send size={17} />} />} onKeyDown={(event) => { if ((event.key === 'Enter' || event.keyCode === 229) && (event.nativeEvent.isComposing || event.keyCode === 229)) return false }} /><div className="composer-hint"><span>{busy ? '正在运行 · 点击方形按钮停止' : 'Enter 发送 · Shift + Enter 换行'}</span><span><ShieldCheck size={13} />工具权限由当前 Agent 配置控制</span></div></div>}</main>{picker && <AgentPicker agents={agents} selected={selected} setSelected={setSelected} onClose={() => setPicker(false)} onConfirm={chooseAgent} busy={busy} locked={Boolean(current)} />}{error && <Toast message={error} onClose={() => setError('')} />}</div>
}

function AgentPicker({ agents, selected, setSelected, onClose, onConfirm, busy, locked }: { agents: Agent[]; selected: Agent | null; setSelected: (agent: Agent) => void; onClose: () => void; onConfirm: () => void; busy: boolean; locked?: boolean }) {
  const [query, setQuery] = useState(''); const visible = agents.filter((agent) => `${agent.name}${agent.description}`.toLowerCase().includes(query.toLowerCase()))
  return <Modal open className="picker-modal" width={640} title={<div><div className="eyebrow">AGENT CATALOG</div><h2>{locked ? '当前会话智能体' : '选择智能体'}</h2></div>} onCancel={onClose} footer={null}>{locked && <div className="notice"><LockKeyhole size={15} />会话已经开始，智能体不可切换；刷新只会影响后续新会话。</div>}<div className="search-box"><Search size={16} /><Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索智能体" /></div><div className="agent-picker-list">{visible.length ? visible.map((agent) => <Button type="text" key={agent.id} className={`agent-option ${selected?.id === agent.id ? 'selected' : ''}`} onClick={() => !locked && setSelected(agent)}><div className="agent-icon"><AgentIcon value={agent.icon} /></div><div><strong>{agent.name}</strong><p>{agent.description || '可配置的 Deep Agent'}</p><small>v{agent.version} · {agent.status === 'published' ? '可用' : agent.status}</small></div>{selected?.id === agent.id && <Check size={17} />}</Button>) : <EmptyState icon={Bot} title="没有可用智能体" body="请联系管理员发布一个智能体。" />}</div>{!locked && <div className="modal-footer"><span className="muted">选择后，首条消息提交即锁定</span><Button type="primary" className="primary" disabled={!selected || busy} onClick={onConfirm}>{busy ? '正在准备…' : '开始对话'}<ArrowUpRight size={15} /></Button></div>}</Modal>
}

function AdminApp() {
  const [user, setUser] = useState<any | null>(null); const [tab, setTab] = useState<AdminTab>('overview'); const [toast, setToast] = useState(''); const [mobileNav, setMobileNav] = useState(false)
  useEffect(() => { api<any>('/api/admin/providers').then(() => setUser({ ok: true })).catch(() => setUser(null)) }, [])
  if (!user) return <AuthGate admin onSuccess={setUser} />
  const navItems = [
    { type: 'group' as const, label: <span className="eyebrow nav-caption">控制台</span>, children: [{ key: 'overview', icon: <LayoutDashboard size={17} />, label: '总览工作台' }] },
    { type: 'group' as const, label: <span className="eyebrow nav-caption">智能体工作室</span>, children: [{ key: 'agents', icon: <Bot size={17} />, label: '智能体配置' }] },
    { type: 'group' as const, label: <span className="eyebrow nav-caption">资源库与权限</span>, children: [{ key: 'models', icon: <Gauge size={17} />, label: '模型资源' }, { key: 'mcp', icon: <Server size={17} />, label: 'MCP 工具连接' }, { key: 'skills', icon: <FileCode2 size={17} />, label: 'Skills 能力包' }, { key: 'permissions', icon: <KeyRound size={17} />, label: '权限组' }, { key: 'organization', icon: <Building2 size={17} />, label: '组织管理', children: [{ key: 'users', icon: <ShieldCheck size={15} />, label: '用户管理' }, { key: 'departments', icon: <Building2 size={15} />, label: '部门' }, { key: 'roles', icon: <Users size={15} />, label: '角色' }] }] },
  ]
  const tabTitle: Record<AdminTab, string> = { overview: '总览工作台', agents: '智能体配置', models: '模型资源', mcp: 'MCP 工具连接', skills: 'Skills 能力包', permissions: '权限组', users: '用户管理', departments: '部门管理', roles: '角色管理' }
  const tabDescription: Record<AdminTab, string> = { overview: '资源健康与近期运行一览。', agents: '组合模型、工具与运行策略，管理智能体配置和发布版本。', models: '管理供应商连接、模型目录与连通性。', mcp: '连接外部工具服务，并检查可用工具。', skills: '管理可复用的 Skill 能力包。', permissions: '分别维护用户、角色、部门的权限组分配，以及权限组的 Skill、MCP 授权。', users: '管理用户所属部门、角色及直接授予的权限组。', departments: '维护部门，并为部门分配可复用权限组。', roles: '维护角色，并为角色分配可复用权限组。' }
  return <div className="admin-shell admin-light"><aside className={`admin-nav ${mobileNav ? 'open' : ''}`}><div className="admin-nav-head"><Brand /><Button type="text" className="icon-button mobile-only" onClick={() => setMobileNav(false)}><X size={17} /></Button></div><AntMenu className="admin-menu" mode="inline" selectedKeys={[tab]} items={navItems} onClick={({ key }) => { setTab(key as AdminTab); setMobileNav(false) }} /><div className="admin-nav-foot"><div className="health-dot"><span />管理服务已连接</div><Button type="text" className="nav-logout" onClick={async () => { await api('/api/admin/logout', { method: 'POST' }); setUser(null) }}><LogOut size={15} />退出后台</Button></div></aside><main className="admin-main"><header className="admin-topbar"><Button type="text" className="icon-button mobile-only" onClick={() => setMobileNav(true)} aria-label="打开导航"><Menu size={18} /></Button><div className="admin-page-title"><div className="eyebrow">DEEP AGENT STUDIO / {tab === 'overview' ? 'WORKSPACE' : tab === 'agents' ? 'AGENT STUDIO' : ['permissions', 'users', 'departments', 'roles'].includes(tab) ? 'ACCESS CONTROL' : 'RESOURCE LIBRARY'}</div><h1>{tabTitle[tab]}</h1><p>{tabDescription[tab]}</p></div><div className="top-actions"><span className="status-chip"><span />PostgreSQL 已连接</span></div></header><div className="admin-content">{tab === 'overview' && <Overview onNavigate={setTab} />}{tab === 'agents' && <AgentsPanel onToast={setToast} onNavigate={setTab} />}{tab === 'models' && <ModelsPanel onToast={setToast} />}{tab === 'mcp' && <McpPanel onToast={setToast} />}{tab === 'skills' && <SkillsPanel onToast={setToast} />}{tab === 'permissions' && <PermissionGroupsPanel onToast={setToast} />}{tab === 'users' && <UserPermissionGroupsPanel onToast={setToast} />}{tab === 'departments' && <OrganizationPanel kind="department" onToast={setToast} />}{tab === 'roles' && <OrganizationPanel kind="role" onToast={setToast} />}</div></main>{toast && <Toast message={toast} onClose={() => setToast('')} />}</div>
}

function PermissionGroupsPanel({ onToast }: { onToast: (message: string) => void }) {
  const [data, setData] = useState<any | null>(null)
  const [editing, setEditing] = useState<any | null>(null)
  const [groupFilter, setGroupFilter] = useState<'all' | 'capability' | 'agent_access'>('all')
  const load = () => api<any>('/api/admin/permission-groups').then(setData)
  useEffect(() => { void load() }, [])
  if (!data) return <section className="resource-panel"><div role="status">正在加载权限组…</div></section>
  if (editing) return <PermissionGroupEditor initial={editing.id ? editing : null} options={data} onClose={() => setEditing(null)} onToast={onToast} onSaved={() => { setEditing(null); void load(); onToast('权限组已保存，运行时授权已刷新') }} />
  const visibleGroups = data.items.filter((group: any) => groupFilter === 'all' || group.group_type === groupFilter)
  return <section className="resource-panel"><PanelHeading eyebrow="ACCESS CONTROL" title="权限组" body="两类授权彼此独立：智能体访问组控制谁能使用指定 Agent；能力组向用户、角色或部门授予 Skill 与 MCP 工具。多来源权限取并集并去重。" action={<Button type="primary" className="primary" onClick={() => setEditing({})}><Plus size={16} />新建权限组</Button>} /><div className="toolbar"><Select aria-label="权限组类型筛选" value={groupFilter} onChange={setGroupFilter} options={[{ value: 'all', label: `全部类型（${data.items.length}）` }, { value: 'agent_access', label: `智能体访问组（${data.items.filter((item: any) => item.group_type === 'agent_access').length}）` }, { value: 'capability', label: `Skill / MCP 能力组（${data.items.filter((item: any) => item.group_type !== 'agent_access').length}）` }]} style={{ minWidth: 230 }} /></div><div className="resource-grid">{visibleGroups.map((group: any) => <ResourceCard key={group.id}><div className="resource-card-top"><div className="provider-logo"><KeyRound size={17} /></div><div><Tag color={group.group_type === 'agent_access' ? 'purple' : 'blue'}>{group.group_type === 'agent_access' ? '智能体访问组' : 'Skill / MCP 能力组'}</Tag><StatusTag color={group.enabled ? 'success' : 'default'}>{group.enabled ? '已启用' : '已停用'}</StatusTag></div></div><h3>{group.name}</h3><p>{group.description || '暂无说明'}</p><div className="card-meta"><span>{group.user_ids.length} 直接用户</span><span>{group.role_ids.length} 角色</span><span>{group.department_ids.length} 部门</span>{group.group_type === 'agent_access' ? <span>{group.agent_ids.length} 智能体</span> : <><span>{group.skill_ids.length} Skill</span><span>{group.mcp_tools.length} MCP 工具</span></>}</div><div className="card-actions"><Button className="ghost-button" onClick={() => setEditing(group)}><Settings2 size={14} />编辑权限组</Button><Button danger type="text" className="icon-button" aria-label={`删除权限组 ${group.name}`} onClick={async () => { try { await api(`/api/admin/permission-groups/${group.id}`, { method: 'DELETE' }); await load(); onToast(`权限组「${group.name}」已删除`) } catch (error) { onToast((error as Error).message) } }}><Trash2 size={15} /></Button></div></ResourceCard>)}</div>{!visibleGroups.length && <EmptyState icon={KeyRound} title="暂无此类权限组" body="创建对应类型的权限组，即可开始配置授权。" />}</section>
}

function PermissionGroupEditor({ initial, options, onClose, onToast, onSaved }: { initial: any; options: any; onClose: () => void; onToast: (message: string) => void; onSaved: () => void }) {
  const [form, setForm] = useState<any>({ name: initial?.name || '', description: initial?.description || '', enabled: initial?.enabled ?? true, group_type: initial?.group_type || 'capability', user_ids: initial?.user_ids || [], role_ids: initial?.role_ids || [], department_ids: initial?.department_ids || [], skill_ids: initial?.skill_ids || [], mcp_tools: initial?.mcp_tools || [], agent_ids: initial?.agent_ids || [] })
  const [saving, setSaving] = useState(false)
  const [resourceDetail, setResourceDetail] = useState<any | null>(null)
  const [picker, setPicker] = useState<'users' | 'roles' | 'departments' | 'skills' | 'mcp-tools' | 'agents' | null>(null)
  const update = (key: string, value: any) => setForm((current: any) => ({ ...current, [key]: value }))
  const toggleMcpTool = (mcpId: string, toolKey: string, checked: boolean) => {
    const next = form.mcp_tools.filter((item: any) => item.mcp_id !== mcpId || item.tool_key !== toolKey)
    if (checked) next.push({ mcp_id: mcpId, tool_key: toolKey })
    update('mcp_tools', next)
  }
  const save = async () => {
    if (!form.name.trim()) return
    setSaving(true)
    try { await api(initial?.id ? '/api/admin/permission-groups/' + initial.id : '/api/admin/permission-groups', { method: initial?.id ? 'PUT' : 'POST', body: JSON.stringify(form) }); onSaved() }
    catch (error) { onToast((error as Error).message) }
    finally { setSaving(false) }
  }
  const skills = (options.skills as Skill[]).filter((skill) => skill.enabled)
  const users = (options.users || []) as { id: string; username: string }[]
  const roles = (options.roles || []) as { id: string; name: string; description?: string; enabled: boolean }[]
  const departments = (options.departments || []) as { id: string; name: string; description?: string; enabled: boolean }[]
  const selectedUsers = users.filter((user) => form.user_ids.includes(user.id))
  const selectedRoles = roles.filter((role) => form.role_ids.includes(role.id))
  const selectedDepartments = departments.filter((department) => form.department_ids.includes(department.id))
  const agents = ((options.agents || []) as Agent[])
  const selectedAgents = agents.filter((agent: any) => form.agent_ids.includes(agent.id))
  const mcps = (options.mcps as Mcp[]).filter((mcp) => mcp.enabled)
  const selectedSkills = skills.filter((skill) => form.skill_ids.includes(skill.id))
  const availableMcpTools = mcps.flatMap((mcp) => Object.entries(mcp.tools || {}).map(([key, tool]: [string, any]) => ({
    id: `${mcp.id}::${key}`, title: key, description: (tool as any)?.description || '暂无说明', secondary: mcp.name,
  })))
  const selectedMcpTools = form.mcp_tools.map((item: any) => {
    const mcp = mcps.find((entry) => entry.id === item.mcp_id)
    const tool = mcp?.tools?.[item.tool_key]
    return { ...item, mcp, description: (tool as any)?.description || '暂无说明' }
  }).filter((item: any) => item.mcp)
  if (resourceDetail) return <PermissionResourceDetail detail={resourceDetail} onBack={() => setResourceDetail(null)} />
  return <><section className="resource-panel editor-page">
    <div className="editor-head"><Button type="text" className="back-button" onClick={onClose}>← 返回权限组</Button><div><div className="eyebrow">ACCESS CONTROL</div><h2>{initial?.id ? '编辑权限组' : '新建权限组'}</h2></div><div className="editor-actions"><Button className="ghost-button" onClick={onClose}>取消</Button><Button type="primary" className="primary" onClick={() => void save()} disabled={saving || !form.name.trim()}><Save size={15} />{saving ? '保存中…' : '保存权限组'}</Button></div></div>
    <div className="editor-layout"><div className="editor-main">
      <FormCard><FormSection icon={KeyRound} title="权限组信息" body="每个权限组只承担一种职责；创建后类型固定，避免授权语义变化。停用后会即时撤销该组贡献的授权。" /><Form layout="vertical" className="admin-form"><Form.Item label="权限组类型"><Select disabled={Boolean(initial?.id)} value={form.group_type} onChange={(value) => update('group_type', value)} options={[{ value: 'capability', label: 'Skill / MCP 能力组' }, { value: 'agent_access', label: '智能体访问组' }]} /></Form.Item><Form.Item label="权限组名称" required><Input value={form.name} onChange={(event) => update('name', event.target.value)} maxLength={120} placeholder={form.group_type === 'agent_access' ? '例如：财务分析 Agent 用户' : '例如：数据分析用户'} /></Form.Item><Form.Item label="说明"><Input value={form.description} onChange={(event) => update('description', event.target.value)} maxLength={500} placeholder="这个权限组面向哪些用户或场景" /></Form.Item><Form.Item><Checkbox checked={form.enabled} onChange={(event) => update('enabled', event.target.checked)}>启用此权限组</Checkbox></Form.Item></Form></FormCard>
      <FormCard><FormSection icon={Users} title="分配对象" body="可直接授予用户，也可通过部门或角色批量继承。多个来源并集生效；此处只管理对象分配，与下方 Skill、MCP 能力授权分开。" />
        <div className="permission-assignee-section"><div className="permission-selection-head"><strong>直接授予用户</strong><Button className="ghost-button" onClick={() => setPicker('users')}><Plus size={15} />添加用户</Button></div>{selectedUsers.length ? <div className="permission-member-list">{selectedUsers.map((user) => <div className="permission-member-row" key={user.id}><div className="user-avatar">{user.username.slice(0, 1).toUpperCase()}</div><strong>{user.username}</strong><Button type="text" className="remove-resource-button" aria-label={'移除用户 ' + user.username} onClick={() => update('user_ids', form.user_ids.filter((id: string) => id !== user.id))}><X size={15} /></Button></div>)}</div> : <EmptySelection label="尚无直接授予用户" hint="用户也可以通过所属部门或角色获得此权限组。" />}</div>
        <div className="permission-assignee-section"><div className="permission-selection-head"><strong>关联角色</strong><Button className="ghost-button" onClick={() => setPicker('roles')}><Plus size={15} />添加角色</Button></div>{selectedRoles.length ? <div className="permission-member-list">{selectedRoles.map((role) => <Tag closable key={role.id} onClose={() => update('role_ids', form.role_ids.filter((id: string) => id !== role.id))}>{role.name}</Tag>)}</div> : <EmptySelection label="尚无关联角色" hint="拥有这些角色的用户将继承此权限组。" />}</div>
        <div className="permission-assignee-section"><div className="permission-selection-head"><strong>关联部门</strong><Button className="ghost-button" onClick={() => setPicker('departments')}><Plus size={15} />添加部门</Button></div>{selectedDepartments.length ? <div className="permission-member-list">{selectedDepartments.map((department) => <Tag closable key={department.id} onClose={() => update('department_ids', form.department_ids.filter((id: string) => id !== department.id))}>{department.name}</Tag>)}</div> : <EmptySelection label="尚无关联部门" hint="属于这些部门的用户将继承此权限组。" />}</div>
      </FormCard>
      {form.group_type === 'agent_access' ? <FormCard><div className="permission-selection-head"><FormSection icon={Bot} title="可访问的智能体" body="用户只要通过直接授权、部门或角色获得此组，即可使用这里选择的已发布智能体。" /><Button className="ghost-button" onClick={() => setPicker('agents')}><Plus size={15} />添加智能体</Button></div>{selectedAgents.length ? <div className="permission-member-list">{selectedAgents.map((agent: any) => <div className="permission-member-row" key={agent.id}><div className="agent-icon"><AgentIcon value={agent.icon} /></div><strong>{agent.name}</strong><Button type="text" className="remove-resource-button" aria-label={'移除智能体 ' + agent.name} onClick={() => update('agent_ids', form.agent_ids.filter((id: string) => id !== agent.id))}><X size={15} /></Button></div>)}</div> : <EmptySelection label="尚未关联智能体" hint="关联后，获得此组的用户才能访问对应 Agent。" />}</FormCard> : <><FormCard><div className="permission-selection-head"><FormSection icon={FileCode2} title="Skill 授权" body="只授予已启用的 Skill；运行时还要求具体 Agent 选择该 Skill。" /><Button className="ghost-button" onClick={() => setPicker('skills')}><Plus size={15} />添加 Skill</Button></div>{selectedSkills.length ? <div className="permission-grant-grid">{selectedSkills.map((skill) => <div className="permission-grant-card selected-resource-card" key={skill.id}><div className="permission-grant-copy"><strong>{skill.name}</strong><p>{skill.description || '暂无说明'}</p></div><Button type="text" className="permission-detail-link" aria-label={'查看 Skill ' + skill.name + ' 详情'} onClick={async () => { try { setResourceDetail({ kind: 'skill', loading: true, resource: skill }); const detail = await api<any>('/api/admin/skills/' + skill.id); setResourceDetail({ kind: 'skill', resource: detail }) } catch (error) { setResourceDetail(null); onToast((error as Error).message) } }}><ExternalLink size={15} />详情</Button><Button type="text" className="remove-resource-button" aria-label={'移除 Skill ' + skill.name} onClick={() => update('skill_ids', form.skill_ids.filter((id: string) => id !== skill.id))}><X size={15} /></Button></div>)}</div> : <EmptySelection label="尚未添加 Skill" hint="点击添加，从已启用的 Skill 中选择。" />}</FormCard><FormCard><div className="permission-selection-head"><FormSection icon={Server} title="MCP 工具授权" body="按 MCP Server 下的具体工具授权；Agent 还必须选择该 Server，才会向模型暴露工具。" /><Button className="ghost-button" onClick={() => setPicker('mcp-tools')}><Plus size={15} />添加 MCP 工具</Button></div>{selectedMcpTools.length ? <div className="permission-grant-grid">{selectedMcpTools.map((item: any) => <div className="permission-grant-card selected-resource-card" key={`${item.mcp_id}:${item.tool_key}`}><div className="permission-grant-copy"><strong>{item.tool_key}</strong><p>{item.description}</p><small>{item.mcp.name}</small></div><Button type="text" className="permission-detail-link" aria-label={'查看 MCP ' + item.mcp.name + ' 详情'} onClick={() => setResourceDetail({ kind: 'mcp', resource: item.mcp })}><ExternalLink size={15} />详情</Button><Button type="text" className="remove-resource-button" aria-label={'移除 MCP 工具 ' + item.tool_key} onClick={() => toggleMcpTool(item.mcp_id, item.tool_key, false)}><X size={15} /></Button></div>)}</div> : <EmptySelection label="尚未添加 MCP 工具" hint="点击添加，按 MCP Server 搜索和选择工具。" />}</FormCard></>}
    </div><aside className="editor-side"><StickyCard><div className="eyebrow">EFFECTIVE GRANTS</div><h3>{form.name || '新权限组'}</h3><div className="config-summary"><span><Users size={14} />直接用户 <b>{form.user_ids.length} 人</b></span><span><Users size={14} />关联角色 <b>{form.role_ids.length} 个</b></span><span><Building2 size={14} />关联部门 <b>{form.department_ids.length} 个</b></span>{form.group_type === 'agent_access' ? <span><Bot size={14} />可访问智能体 <b>{form.agent_ids.length} 个</b></span> : <><span><FileCode2 size={14} />Skills <b>{form.skill_ids.length} 项</b></span><span><Server size={14} />MCP 工具 <b>{form.mcp_tools.length} 项</b></span></>}</div><div className="notice small"><CircleHelp size={14} />用户直接授权、部门和角色来源取并集并去重；保存后会刷新 Agent 运行时缓存。</div></StickyCard></aside></div>
  </section><MultiResourcePicker open={picker !== null} title={picker === 'users' ? '直接授予用户' : picker === 'roles' ? '关联角色' : picker === 'departments' ? '关联部门' : picker === 'agents' ? '关联智能体' : picker === 'skills' ? '添加 Skill' : '添加 MCP 工具'} eyebrow={picker === 'users' || picker === 'roles' || picker === 'departments' ? 'PERMISSION GROUP / ASSIGNEES' : 'PERMISSION GROUP / RESOURCES'} layout={picker === 'users' || picker === 'roles' || picker === 'departments' ? 'list' : 'cards'} options={picker === 'users' ? users.map((user) => ({ id: user.id, title: user.username, description: '普通用户' })) : picker === 'roles' ? roles.filter((role) => role.enabled).map((role) => ({ id: role.id, title: role.name, description: role.description || '暂无说明' })) : picker === 'departments' ? departments.filter((department) => department.enabled).map((department) => ({ id: department.id, title: department.name, description: department.description || '暂无说明' })) : picker === 'agents' ? agents.filter((agent: any) => agent.status === 'published').map((agent: any) => ({ id: agent.id, title: agent.name, description: agent.description || '暂无说明' })) : picker === 'skills' ? skills.map((skill) => ({ id: skill.id, title: skill.name, description: skill.description || '暂无说明' })) : availableMcpTools} selected={picker === 'users' ? form.user_ids : picker === 'roles' ? form.role_ids.filter((id: string) => roles.some((role) => role.id === id && role.enabled)) : picker === 'departments' ? form.department_ids.filter((id: string) => departments.some((department) => department.id === id && department.enabled)) : picker === 'agents' ? form.agent_ids : picker === 'skills' ? form.skill_ids : form.mcp_tools.map((item: any) => `${item.mcp_id}::${item.tool_key}`)} onCancel={() => setPicker(null)} onConfirm={(value) => { if (picker === 'users') update('user_ids', value); else if (picker === 'roles') { const inactive = form.role_ids.filter((id: string) => roles.some((role) => role.id === id && !role.enabled)); update('role_ids', [...inactive, ...value]) } else if (picker === 'departments') { const inactive = form.department_ids.filter((id: string) => departments.some((department) => department.id === id && !department.enabled)); update('department_ids', [...inactive, ...value]) } else if (picker === 'agents') update('agent_ids', value); else if (picker === 'skills') update('skill_ids', value); else update('mcp_tools', value.map((id) => { const separator = id.indexOf('::'); return { mcp_id: id.slice(0, separator), tool_key: id.slice(separator + 2) } })); setPicker(null) }} /></>
}

function PermissionResourceDetail({ detail, onBack }: { detail: any; onBack: () => void }) {
  const resource = detail.resource
  const skill = detail.kind === 'skill'
  const tools = Object.entries(resource.tools || {}) as [string, any][]
  return <section className="resource-panel editor-page"><div className="editor-head"><Button type="text" className="back-button" onClick={onBack}>← 返回权限组</Button><div><div className="eyebrow">{skill ? 'SKILL DETAIL · READ ONLY' : 'MCP DETAIL · READ ONLY'}</div><h2>{resource.name}</h2></div><Tag color="blue">只读详情</Tag></div>{detail.loading ? <div role="status">正在加载 Skill 详情…</div> : <div className="editor-layout"><div className="editor-main"><FormCard><FormSection icon={skill ? FileCode2 : Server} title="基本信息" body={resource.description || '暂无说明'} /><dl className="permission-detail-fields">{skill ? <><div><dt>版本</dt><dd>{resource.version || '—'}</dd></div><div><dt>触发条件</dt><dd>{resource.trigger || '—'}</dd></div><div><dt>文件位置</dt><dd>{resource.path || '—'}</dd></div><div><dt>状态</dt><dd>{resource.enabled ? '已启用' : '已停用'}</dd></div></> : <><div><dt>连接方式</dt><dd>{resource.transport || '—'}</dd></div><div><dt>服务地址</dt><dd>{resource.endpoint || resource.command || '—'}</dd></div><div><dt>连接状态</dt><dd>{resource.health_status === 'healthy' ? '健康' : resource.health_status === 'error' ? '异常' : '待验证'}</dd></div><div><dt>可用工具</dt><dd>{tools.length} 个</dd></div></>}</dl></FormCard>{skill ? <FormCard><FormSection icon={FileCode2} title="Skill 文档" body="内容只读，不会在权限查看页中修改。" /><pre className="permission-skill-content">{resource.content || '未找到 SKILL.md 内容。'}</pre></FormCard> : <FormCard><FormSection icon={Server} title="工具目录" body="此 MCP Server 当前发现的工具。" />{tools.length ? <div className="permission-grant-grid">{tools.map(([name, tool]) => <div className="permission-detail-tool" key={name}><strong>{name}</strong><p>{tool?.description || '暂无说明'}</p></div>)}</div> : <p className="muted">尚未发现工具。</p>}</FormCard>}</div></div>}</section>
}

type PickerOption = { id: string; title: string; description?: string; secondary?: string }

function EmptySelection({ label, hint }: { label: string; hint: string }) {
  return <div className="empty-selection"><strong>{label}</strong><span>{hint}</span></div>
}

function MultiResourcePicker({ open, title, eyebrow, options, selected, layout = 'cards', onCancel, onConfirm }: {
  open: boolean; title: string; eyebrow: string; options: PickerOption[]; selected: string[];
  layout?: 'cards' | 'list'; onCancel: () => void; onConfirm: (selected: string[]) => void
}) {
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState(selected)
  const selectedKey = selected.join('\u0000')
  useEffect(() => {
    if (open) { setDraft(selected); setQuery('') }
  }, [open, selectedKey])
  const visible = options.filter((option) => `${option.title} ${option.description || ''} ${option.secondary || ''}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <Modal open={open} className="resource-picker-modal" width={760} title={<div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2></div>} onCancel={onCancel} footer={null} destroyOnHidden>
    <div className="resource-picker-toolbar"><div className="search-box"><Search size={16} /><Input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索名称或描述" allowClear /></div><span>{draft.length} 项已选</span></div>
    <div className={`resource-picker-options ${layout === 'list' ? 'list-layout' : 'card-layout'}`}>
      {visible.map((option) => <Checkbox key={option.id} checked={draft.includes(option.id)} onChange={(event) => setDraft((current) => event.target.checked ? [...new Set([...current, option.id])] : current.filter((id) => id !== option.id))}><span className="resource-picker-option-copy"><strong>{option.title}</strong>{option.secondary && <small>{option.secondary}</small>}{layout === 'cards' && <p>{option.description || '暂无说明'}</p>}</span></Checkbox>)}
    </div>
    {!visible.length && <EmptyState icon={Search} title={query ? '没有匹配的资源' : '暂无可选资源'} body={query ? '试试其他名称或描述关键词。' : '当前没有可添加的资源。'} />}
    <div className="modal-footer"><span className="muted">可多选；确认后才会更新当前配置</span><div><Button className="ghost-button" onClick={onCancel}>取消</Button><Button type="primary" className="primary" onClick={() => onConfirm(draft)}>确认选择（{draft.length}）</Button></div></div>
  </Modal>
}

function UserPermissionGroupsPanel({ onToast }: { onToast: (message: string) => void }) {
  const [data, setData] = useState<any | null>(null)
  const [editing, setEditing] = useState<any | null>(null)
  const load = async () => { const [users, groups, roles, departments] = await Promise.all([api<any>('/api/admin/users'), api<any>('/api/admin/permission-groups'), api<any>('/api/admin/roles'), api<any>('/api/admin/departments')]); setData({ users: users.items, groups: groups.items, roles: roles.items, departments: departments.items }) }
  useEffect(() => { void load().catch((error) => onToast((error as Error).message)) }, [])
  if (!data) return <section className="resource-panel"><div role="status">正在加载用户…</div></section>
  const userGroups = (user: any) => data.groups.flatMap((group: any) => {
    const origins = [user.direct_groups.some((item: any) => item.id === group.id && item.enabled) && '直接', user.department_id && user.department_enabled && group.department_ids.includes(user.department_id) && '部门', user.roles.some((role: any) => role.enabled && group.role_ids.includes(role.id)) && '角色'].filter(Boolean)
    return origins.length ? [{ ...group, origins }] : []
  })
  return <><section className="resource-panel"><PanelHeading eyebrow="ACCESS CONTROL / USERS" title="用户管理" body="维护用户所属部门和多个角色；权限组可直接授予用户，也可由部门或角色继承。这里展示权限组来源，具体分配在“权限组”菜单维护。" /><div className="user-permission-list">{data.users.map((user: any) => { const groups = userGroups(user); return <div className="user-permission-row user-access-row" key={user.id}><div className="user-permission-identity"><div className="user-avatar">{user.username.slice(0, 1).toUpperCase()}</div><strong>{user.username}</strong></div><div className="user-access-org"><span>{user.department_name ? `${user.department_name}${user.department_enabled ? '' : ' · 已停用'}` : '未分配部门'}</span><div className="user-permission-assigned">{user.roles.length ? user.roles.map((role: any) => <Tag key={role.id} color={role.enabled ? undefined : 'default'}>{role.name}{!role.enabled && ' · 已停用'}</Tag>) : <span className="muted">未分配角色</span>}</div></div><div className="user-permission-assigned user-access-groups">{groups.length ? groups.map((group: any) => <Tag key={group.id} color={group.enabled ? 'purple' : 'default'}>{group.name} · {group.origins.join('/')}{!group.enabled && ' · 已停用'}</Tag>) : <span className="muted">未获得权限组</span>}</div><Button className="ghost-button" onClick={() => setEditing(user)}><Settings2 size={14} />部门与角色</Button></div> })}</div>{!data.users.length && <EmptyState icon={ShieldCheck} title="暂无普通用户" body="注册用户会显示在这里。" />}</section>{editing && <UserOrganizationEditor user={editing} roles={data.roles} departments={data.departments} onCancel={() => setEditing(null)} onToast={onToast} onSaved={() => { setEditing(null); void load() }} />}</>
}

function UserOrganizationEditor({ user, roles, departments, onCancel, onToast, onSaved }: { user: any; roles: any[]; departments: any[]; onCancel: () => void; onToast: (message: string) => void; onSaved: () => void }) {
  const [departmentId, setDepartmentId] = useState<string | undefined>(user.department_id || undefined)
  const [roleIds, setRoleIds] = useState<string[]>(user.roles.map((role: any) => role.id))
  const [pickerOpen, setPickerOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  return <Modal open width={560} className="user-organization-modal" title="部门与角色" onCancel={onCancel} footer={null} destroyOnHidden>
    <div className="organization-user"><div className="user-avatar">{user.username.slice(0, 1).toUpperCase()}</div><div><span>正在编辑用户</span><strong>{user.username}</strong></div></div>
    <Form layout="vertical" className="admin-form organization-form">
      <Form.Item label="所属部门"><Select allowClear value={departmentId} onChange={setDepartmentId} placeholder="选择一个部门" options={departments.map((item) => ({ value: item.id, label: item.enabled ? item.name : `${item.name}（已停用）`, disabled: !item.enabled }))} /></Form.Item>
      <section className="organization-roles" aria-label="用户角色">
        <div className="organization-roles-head"><div><strong>用户角色</strong><span>已选 {roleIds.length} 个</span></div><Button className="ghost-button" size="small" onClick={() => setPickerOpen(true)}><Plus size={14} />选择角色</Button></div>
        {roleIds.length ? <div className="organization-role-tags">{roles.filter((role) => roleIds.includes(role.id)).map((role) => <Tag key={role.id} closable onClose={() => setRoleIds((ids) => ids.filter((id) => id !== role.id))}>{role.name}{!role.enabled && ' · 已停用'}</Tag>)}</div> : <p className="organization-role-empty">尚未分配角色，可同时选择多个角色。</p>}
      </section>
    </Form>
    <div className="modal-footer organization-footer"><span className="muted">用户通过部门和角色继承相应权限组</span><div className="organization-footer-actions"><Button className="ghost-button" onClick={onCancel}>取消</Button><Button type="primary" className="primary" loading={saving} onClick={async () => { setSaving(true); try { await api(`/api/admin/users/${user.id}/organization`, { method: 'PUT', body: JSON.stringify({ department_id: departmentId || null, role_ids: roleIds }) }); onToast('用户部门与角色已更新'); onSaved() } catch (error) { onToast((error as Error).message) } finally { setSaving(false) } }}>保存</Button></div></div>
    <MultiResourcePicker open={pickerOpen} title="选择用户角色" eyebrow="USER / ROLES" layout="list" options={roles.filter((role) => role.enabled).map((role) => ({ id: role.id, title: role.name, description: role.description || '暂无说明' }))} selected={roleIds.filter((id) => roles.some((role) => role.id === id && role.enabled))} onCancel={() => setPickerOpen(false)} onConfirm={(ids) => { const inactive = roleIds.filter((id) => roles.some((role) => role.id === id && !role.enabled)); setRoleIds([...inactive, ...ids]); setPickerOpen(false) }} />
  </Modal>
}

function OrganizationPanel({ kind, onToast }: { kind: 'department' | 'role'; onToast: (message: string) => void }) {
  const [items, setItems] = useState<any[] | null>(null)
  const [groups, setGroups] = useState<any[]>([])
  const [editing, setEditing] = useState<any | null>(null)
  const [form, setForm] = useState<any>({})
  const [saving, setSaving] = useState(false)
  const endpoint = kind === 'department' ? '/api/admin/departments' : '/api/admin/roles'
  const title = kind === 'department' ? '部门' : '角色'
  const load = async () => { const [resources, permissionGroups] = await Promise.all([api<any>(endpoint), api<any>('/api/admin/permission-groups')]); setItems(resources.items); setGroups(permissionGroups.items) }
  useEffect(() => { void load().catch((error) => onToast((error as Error).message)) }, [endpoint])
  const beginEdit = (item: any = null) => { setEditing(item || {}); setForm({ name: item?.name || '', description: item?.description || '', enabled: item?.enabled ?? true }) }
  if (!items) return <section className="resource-panel"><div role="status">正在加载{title}…</div></section>
  return <section className="resource-panel"><PanelHeading eyebrow={`ACCESS CONTROL / ${kind.toUpperCase()}S`} title={`${title}管理`} body={`${title}用于组织用户；权限组与${title}的关联统一在「权限组」菜单中维护，用户通过所属${title}继承授权。`} action={<Button type="primary" className="primary" onClick={() => beginEdit()}><Plus size={16} />新建{title}</Button>} /><div className="resource-grid">{items.map((item) => <ResourceCard key={item.id}><div className="resource-card-top"><div className="provider-logo"><Building2 size={17} /></div><StatusTag color={item.enabled ? 'success' : 'default'}>{item.enabled ? '已启用' : '已停用'}</StatusTag></div><h3>{item.name}</h3><p>{item.description || '暂无说明'}</p><div className="user-permission-assigned">{item.group_ids.length ? item.group_ids.map((id: string) => { const group = groups.find((entry) => entry.id === id); return group && <Tag key={id} color={group.enabled ? 'purple' : 'default'}>{group.name}</Tag> }) : <span className="muted">未关联权限组</span>}</div><div className="card-actions"><Button className="ghost-button" onClick={() => beginEdit(item)}><Settings2 size={14} />编辑{title}</Button><Button danger type="text" className="icon-button" aria-label={`删除${title} ${item.name}`} onClick={() => Modal.confirm({ title: `删除${title}「${item.name}」？`, content: kind === 'department' ? '用户会变为未分配部门；已有角色和直接权限组不会改变。' : '用户将失去此角色继承的权限组；其他授权来源不受影响。', okText: '删除', cancelText: '取消', okButtonProps: { danger: true }, onOk: async () => { await api(`${endpoint}/${item.id}`, { method: 'DELETE' }); await load(); onToast(`${title}已删除`) } })}><Trash2 size={15} /></Button></div></ResourceCard>)}</div>{!items.length && <EmptyState icon={Building2} title={`还没有${title}`} body={`先创建${title}；${title}对应的权限组请在「权限组」菜单中配置。`} />}
    <Modal open={editing !== null} width={650} title={<div><div className="eyebrow">ACCESS CONTROL</div><h2>{editing?.id ? `编辑${title}` : `新建${title}`}</h2></div>} onCancel={() => setEditing(null)} footer={null} destroyOnHidden><Form layout="vertical" className="admin-form"><Form.Item label={`${title}名称`} required><Input value={form.name || ''} maxLength={120} onChange={(event) => setForm((value: any) => ({ ...value, name: event.target.value }))} placeholder={`输入${title}名称`} /></Form.Item><Form.Item label="说明"><Input value={form.description || ''} maxLength={500} onChange={(event) => setForm((value: any) => ({ ...value, description: event.target.value }))} placeholder="可选" /></Form.Item><Form.Item><Checkbox checked={form.enabled ?? true} onChange={(event) => setForm((value: any) => ({ ...value, enabled: event.target.checked }))}>启用此{title}</Checkbox></Form.Item><div className="permission-info-note">权限组与用户、角色、部门之间的授权关系，请统一在「权限组」菜单中维护。</div></Form><div className="modal-footer"><span className="muted">保存后即时影响该来源的授权</span><div><Button className="ghost-button" onClick={() => setEditing(null)}>取消</Button><Button type="primary" className="primary" loading={saving} disabled={!form.name?.trim()} onClick={async () => { setSaving(true); try { await api(editing?.id ? `${endpoint}/${editing.id}` : endpoint, { method: editing?.id ? 'PUT' : 'POST', body: JSON.stringify(form) }); setEditing(null); await load(); onToast(`${title}已保存`) } catch (error) { onToast((error as Error).message) } finally { setSaving(false) } }}>保存</Button></div></div></Modal>
  </section>
}

function Overview({ onNavigate }: { onNavigate: (tab: AdminTab) => void }) {
  const [data, setData] = useState<{ agents: Agent[]; models: Model[]; mcps: Mcp[]; skills: Skill[] } | null>(null)
  useEffect(() => { Promise.all([api<{ items: Agent[] }>('/api/admin/agents'), api<{ items: Model[] }>('/api/admin/models'), api<{ items: Mcp[] }>('/api/admin/mcps'), api<{ items: Skill[] }>('/api/admin/skills')]).then(([agents, models, mcps, skills]) => setData({ agents: agents.items, models: models.items, mcps: mcps.items, skills: skills.items })) }, [])
  const stats = [{ label: '已发布智能体', value: data?.agents.filter((a) => a.status === 'published').length ?? '—', icon: Bot, tone: 'violet' }, { label: '可用模型', value: data?.models.filter((m) => m.enabled).length ?? '—', icon: Gauge, tone: 'blue' }, { label: 'MCP 连接', value: data?.mcps.filter((m) => m.health_status === 'healthy').length ?? '—', icon: Server, tone: 'green' }, { label: '已加载 Skills', value: data?.skills.filter((s) => s.enabled).length ?? '—', icon: FileCode2, tone: 'amber' }]
  return <div className="overview"><Card className="hero-strip" styles={{ body: { padding: 0 } }}><div><div className="eyebrow">GOOD MORNING, BUILDER</div><h2>把 Agent 变成产品能力。</h2><p>从模型、工具到 Skill，所有运行时依赖都在这里版本化管理。</p></div><div className="hero-graphic"><div className="pulse-ring" /><Sparkles size={31} /></div></Card><div className="stat-grid">{stats.map(({ label, value, icon: Icon, tone }) => <Card className="stat-card" key={label} styles={{ body: { padding: 0 } }}><div className={`stat-icon ${tone}`}><Icon size={18} /></div><Statistic title={label} value={value} /><small><Activity size={12} />实时资源状态</small></Card>)}</div><div className="overview-grid"><PanelCard className="quick-panel"><div className="panel-title"><div><div className="eyebrow">QUICK START</div><h3>下一步做什么？</h3></div><Zap size={18} /></div><QuickAction icon={Bot} title="创建一个智能体" body="组合模型、MCP 与 Skill" onClick={() => onNavigate('agents')} /><QuickAction icon={Server} title="验证 MCP Server" body="发现工具并检查健康状态" onClick={() => onNavigate('mcp')} /><QuickAction icon={FileCode2} title="上传一个 Skill" body="让 Agent 按需加载新能力" onClick={() => onNavigate('skills')} /></PanelCard><PanelCard className="architecture-panel"><div className="panel-title"><div><div className="eyebrow">RUNTIME ARCHITECTURE</div><h3>一次配置，持续复用</h3></div><ExternalLink size={16} /></div><div className="architecture-flow"><div><Bot size={17} /><span>Agent Config</span></div><i /><div><SquareTerminal size={17} /><span>Deep Agent</span></div><i /><div><Database size={17} /><span>LangGraph State</span></div></div><p>会话固定绑定 <code>agent_id + config_version</code>，旧会话与新发布版本彼此隔离。</p></PanelCard></div></div>
}
function QuickAction({ icon: Icon, title, body, onClick }: { icon: any; title: string; body: string; onClick: () => void }) { return <Button type="text" className="quick-action" onClick={onClick}><div className="quick-icon"><Icon size={17} /></div><div><strong>{title}</strong><span>{body}</span></div><ArrowUpRight size={16} /></Button> }

function AgentsPanel({ onToast, onNavigate }: { onToast: (s: string) => void; onNavigate: (tab: AdminTab) => void }) {
  const [agents, setAgents] = useState<Agent[]>([]); const [models, setModels] = useState<Model[]>([]); const [mcps, setMcps] = useState<Mcp[]>([]); const [skills, setSkills] = useState<Skill[]>([]); const [permissionGroups, setPermissionGroups] = useState<any[]>([]); const [editing, setEditing] = useState<any | null>(null); const [query, setQuery] = useState('')
  const load = () => Promise.all([api<{ items: Agent[] }>('/api/admin/agents'), api<{ items: Model[] }>('/api/admin/models'), api<{ items: Mcp[] }>('/api/admin/mcps'), api<{ items: Skill[] }>('/api/admin/skills'), api<{ items: any[] }>('/api/admin/permission-groups')]).then(([a, m, c, s, groups]) => { setAgents(a.items); setModels(m.items); setMcps(c.items); setSkills(s.items); setPermissionGroups(groups.items) })
  useEffect(() => { load() }, [])
  if (editing) return <AgentEditor initial={editing.id ? editing : null} models={models} mcps={mcps} skills={skills} permissionGroups={permissionGroups} onNavigate={onNavigate} onClose={() => setEditing(null)} onSaved={(published) => { setEditing(null); load(); onToast(published ? '智能体已发布' : '智能体草稿已保存') }} onToast={onToast} />
  const visible = agents.filter((agent) => `${agent.name}${agent.description}`.toLowerCase().includes(query.toLowerCase()))
  return <section className="resource-panel"><PanelHeading eyebrow="AGENT CATALOG" title="智能体列表" body="以版本化配置发布 Deep Agent，用户会话绑定发布时的版本。" action={<Button type="primary" className="primary" onClick={() => setEditing({})}><Plus size={16} />新建智能体</Button>} /><div className="toolbar"><div className="search-box"><Search size={16} /><Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索智能体" /></div><span className="muted">{agents.length} 个配置 · {agents.filter((a) => a.status === 'published').length} 个已发布</span></div><div className="resource-grid">{visible.map((agent) => <ResourceCard className="agent-resource" key={agent.id}><div className="resource-card-top"><div className="agent-icon large"><AgentIcon value={agent.icon} /></div><div className="agent-card-top-meta"><StatusTag className={agent.status} color={agent.status === 'published' ? 'success' : agent.status === 'disabled' ? 'default' : 'processing'}>{agent.status === 'published' ? '已发布' : agent.status === 'disabled' ? '已禁用' : '草稿'}</StatusTag><span className="agent-version">v{agent.version}</span></div></div><h3>{agent.name}</h3><p title={agent.description || '暂无描述'}>{agent.description || '暂无描述'}</p><div className="card-meta"><span>{(agent.config?.mcp_ids ?? agent.mcp_ids ?? []).length} MCP</span><span>{(agent.config?.skill_ids ?? agent.skill_ids ?? []).length} Skill</span></div><div className="card-actions"><Button className="ghost-button" onClick={async () => { const data = await api<any>(`/api/admin/agents/${agent.id}`); setEditing(data) }}><Settings2 size={14} />编辑配置</Button><Button type="text" className="icon-button" onClick={async () => { await api(`/api/admin/agents/${agent.id}/status`, { method: 'POST', body: JSON.stringify({ enabled: agent.status !== 'published' }) }); load(); onToast('智能体状态已更新') }}>{agent.status === 'published' ? <LockKeyhole size={15} /> : <Check size={15} />}</Button></div></ResourceCard>)}</div>{!visible.length && <EmptyState icon={Bot} title="没有匹配的智能体" body="尝试调整搜索关键词，或创建一个新的 Agent。" />}</section>
}

function AgentRuntimeFields({ form, update }: { form: any; update: (key: string, value: any) => void }) {
  const summary = form.summary || {}
  const [subagentsText, setSubagentsText] = useState(JSON.stringify(form.subagents || [], null, 2))
  const [subagentsError, setSubagentsError] = useState('')
  useEffect(() => setSubagentsText(JSON.stringify(form.subagents || [], null, 2)), [form.subagents])
  const setSummary = (key: string, value: any) => {
    const next = { ...summary, [key]: value }
    update('summary', next)
  }
  const triggerTokens = Array.isArray(summary.trigger)
    ? Number(summary.trigger.find((item: any) => Array.isArray(item) && item[0] === 'tokens')?.[1] ?? 800_000)
    : Number(summary.trigger?.tokens ?? 800_000)
  const commitSubagents = () => {
    try {
      const parsed = JSON.parse(subagentsText)
      if (!Array.isArray(parsed)) throw new Error('必须是数组')
      update('subagents', parsed)
      setSubagentsError('')
    } catch (error) {
      setSubagentsError(`Subagents JSON 无效：${(error as Error).message}`)
    }
  }
  const keepKind = summary.keep?.[0] || 'messages'
  const keepValue = summary.keep?.[1] ?? 20
  const keepInputValue = keepKind === 'fraction' ? Math.round(Number(keepValue) * 1000) / 10 : keepValue
  const truncate = summary.truncate_args_settings || {}
  return <>
    <FormCard>
      <FormSection icon={Database} title="运行时与存储" body="配置 Agent 的工作区、长期记忆和子智能体；上下文摘要已单独拆分到下方。" />
      <Form layout="vertical" className="admin-form"><div className="field-grid"><Form.Item label="Backend 类型" htmlFor="runtime-backend" required><Select id="runtime-backend" aria-label="Backend 类型" style={{ width: '100%' }} value={form.backend?.type || 'project'} onChange={(value) => update('backend', value === 'state' ? { type: 'state' } : { type: 'project', virtual_mode: true })} options={[{ value: "project", label: <>用户隔离 Workspace（Web）</> }, { value: "state", label: <>StateBackend（仅临时文件）</> }]} /></Form.Item><Form.Item label="记忆路径" htmlFor="memory-paths"><Input id="memory-paths" value={(form.memory_paths || []).join(', ')} onChange={(e) => update('memory_paths', e.target.value.split(',').map((item: string) => item.trim()).filter(Boolean))} placeholder="/memories/user, /memories/team" /></Form.Item></div>
      <Form.Item label="Subagents 配置（JSON 数组）" htmlFor="subagents-json" validateStatus={subagentsError ? 'error' : undefined} help={subagentsError || '留空表示不挂载子智能体；保存或离开输入框时会校验 JSON。'}><Input.TextArea id="subagents-json" className="code-editor" value={subagentsText} onChange={(e) => setSubagentsText(e.target.value)} onBlur={commitSubagents} rows={7} spellCheck={false} placeholder='[{"name":"researcher","description":"负责检索资料","system_prompt":"..."}]' /></Form.Item></Form>
      <div className="notice small"><CircleHelp size={14} />Web 服务端使用按用户隔离的磁盘 workspace，普通文件不会跨用户共享；/memories/ 与 /skills/ 继续由 StoreBackend 管理。</div>
    </FormCard>
    <FormCard>
      <FormSection icon={Sparkles} title="上下文摘要" body="接近上下文窗口上限时压缩较早的对话，尽量保留最近消息；触发阈值只按 token 数计算。" />
      <Form layout="vertical" className="admin-form"><Form.Item><Checkbox className="toggle-line" checked={summary.enabled !== false} onChange={(e) => setSummary('enabled', e.target.checked)}>启用上下文摘要</Checkbox></Form.Item>
      <div className="field-grid summary-config-grid"><Form.Item label="摘要触发阈值（token）" htmlFor="summary-trigger-tokens" help="当前默认 800,000 token；若模型上下文约 1M，相当于约 80%。只由 token 数触发，不受消息条数影响。"><Input id="summary-trigger-tokens" type="number" min="1" step="1000" value={triggerTokens} onChange={(e) => setSummary('trigger', [['tokens', Number(e.target.value)]])} /></Form.Item><Form.Item label="压缩后保留" htmlFor="summary-keep-kind" help="触发摘要后保留较新的对话，其余历史交给摘要模型压缩。"><Select id="summary-keep-kind" aria-label="压缩后保留" style={{ width: '100%' }} value={keepKind} onChange={(value) => setSummary('keep', [value, value === 'fraction' ? 0.2 : 20])} options={[{ value: "messages", label: <>最近消息条数</> }, { value: "fraction", label: <>上下文比例</> }]} /></Form.Item></div>
      <Form.Item label={keepKind === 'fraction' ? '保留比例（%）' : '保留消息条数'} htmlFor="summary-keep-value" help={keepKind === 'fraction' ? '例如 20 表示保留约 20% 的上下文；底层按 0 到 1 的比例保存。' : '保留最近的 N 条消息作为原始对话，其余内容用于生成摘要。'}><Input id="summary-keep-value" aria-label={keepKind === 'fraction' ? '保留比例（%）' : '保留消息条数'} type="number" min={keepKind === 'fraction' ? '1' : '1'} max={keepKind === 'fraction' ? '100' : undefined} step={keepKind === 'fraction' ? '1' : '1'} value={keepInputValue} onChange={(e) => setSummary('keep', [keepKind, keepKind === 'fraction' ? Number(e.target.value) / 100 : Number(e.target.value)])} /></Form.Item>
      <Form.Item label="生成摘要最多使用 token 数" htmlFor="summary-trim-tokens" help="对应 trim_tokens_to_summarize；限制送入摘要模型的历史内容量，不限制摘要结果长度，也不是聊天模型的上下文窗口。"><Input id="summary-trim-tokens" aria-label="生成摘要最多使用 token 数" type="number" min="1" value={summary.trim_tokens_to_summarize ?? 4000} onChange={(e) => setSummary('trim_tokens_to_summarize', Number(e.target.value))} /></Form.Item>
      <Form.Item label="摘要提示词（可选）" htmlFor="summary-prompt"><Input.TextArea id="summary-prompt" className="prompt-editor" value={summary.summary_prompt || ''} onChange={(e) => setSummary('summary_prompt', e.target.value)} rows={6} placeholder="留空使用 Deep Agents 默认摘要提示词。" /></Form.Item>
      <Disclosure className="advanced-config" label="高级：工具参数截断"><Checkbox className="toggle-line" checked={Boolean(truncate.trigger)} onChange={(e) => setSummary('truncate_args_settings', e.target.checked ? { trigger: ['messages', 50], keep: ['messages', 20], max_length: 2000, truncation_text: '...(argument truncated)' } : null)}>启用旧消息中的工具参数截断</Checkbox>{truncate.trigger && <><div className="field-grid"><Form.Item label="截断触发条件（JSON）" htmlFor="truncate-trigger"><Input id="truncate-trigger" value={JSON.stringify(truncate.trigger)} onChange={(e) => { try { setSummary('truncate_args_settings', { ...truncate, trigger: JSON.parse(e.target.value) }) } catch { /* wait for valid JSON */ } }} /></Form.Item><Form.Item label="保留条件（JSON）" htmlFor="truncate-keep"><Input id="truncate-keep" value={JSON.stringify(truncate.keep || ['messages', 20])} onChange={(e) => { try { setSummary('truncate_args_settings', { ...truncate, keep: JSON.parse(e.target.value) }) } catch { /* wait for valid JSON */ } }} /></Form.Item></div><div className="field-grid"><Form.Item label="参数最大字符数" htmlFor="truncate-max-length"><Input id="truncate-max-length" type="number" min="1" value={truncate.max_length ?? 2000} onChange={(e) => setSummary('truncate_args_settings', { ...truncate, max_length: Number(e.target.value) })} /></Form.Item><Form.Item label="截断替换文本" htmlFor="truncate-text"><Input id="truncate-text" value={truncate.truncation_text ?? '...(argument truncated)'} onChange={(e) => setSummary('truncate_args_settings', { ...truncate, truncation_text: e.target.value })} /></Form.Item></div></>}</Disclosure></Form>
    </FormCard>
  </>
}

function AgentEditor({ initial, models, mcps, skills, permissionGroups, onNavigate, onClose, onSaved, onToast }: { initial: any; models: Model[]; mcps: Mcp[]; skills: Skill[]; permissionGroups: any[]; onNavigate: (tab: AdminTab) => void; onClose: () => void; onSaved: (published: boolean) => void; onToast: (s: string) => void }) {
  const config = initial?.config || {}
  const savedSummary = config.summary || {}
  const savedTokenTrigger = Array.isArray(savedSummary.trigger)
    ? savedSummary.trigger.find((item: any) => Array.isArray(item) && item[0] === 'tokens')
    : null
  const [form, setForm] = useState<any>({ name: initial?.name || '', icon: initial?.icon || '✦', description: initial?.description || '', system_prompt: config.system_prompt || '', model_id: initial?.model_id || '', access_mode: initial?.access_mode || 'public', access_group_ids: initial?.access_group_ids || [], backend: config.backend || { type: 'project', virtual_mode: true }, mcp_ids: config.mcp_ids || [], skill_ids: config.skill_ids || [], summary: { ...savedSummary, enabled: savedSummary.enabled ?? true, trigger: [['tokens', savedTokenTrigger?.[1] ?? savedSummary.trigger?.tokens ?? 800_000]], keep: savedSummary.keep || ['messages', 20], trim_tokens_to_summarize: savedSummary.trim_tokens_to_summarize ?? 4_000, summary_prompt: savedSummary.summary_prompt || '', truncate_args_settings: savedSummary.truncate_args_settings || null }, tool_policies: { ...Object.fromEntries(toolDefaults.map((tool) => [tool, { mode: defaultToolMode(tool) }])), ...(config.tool_policies || {}) }, subagents: config.subagents || [], memory_paths: config.memory_paths || [], expected_version: initial?.version })
  const [saving, setSaving] = useState(false)
  const [picker, setPicker] = useState<'mcps' | 'skills' | 'agent-groups' | null>(null)
  const [agentId, setAgentId] = useState<string | undefined>(initial?.id)
  const [currentVersion, setCurrentVersion] = useState<number | undefined>(initial?.version)
  const [pendingPublishVersion, setPendingPublishVersion] = useState<number | undefined>()
  const update = (key: string, value: any) => {
    setPendingPublishVersion(undefined)
    setForm((current: any) => ({ ...current, [key]: value }))
  }
  const save = async (publish = false) => {
    if (!form.name.trim()) { onToast('请填写智能体名称'); return }
    if (!form.model_id) { onToast('请选择运行模型'); return }
    setSaving(true)
    try {
      if (publish && agentId && pendingPublishVersion === currentVersion) {
        try {
          const published = await api<any>(`/api/admin/agents/${agentId}/publish`, { method: 'POST', body: JSON.stringify({ expected_version: pendingPublishVersion }) })
          setCurrentVersion(published.version)
          setPendingPublishVersion(undefined)
          onSaved(true)
        } catch (error) {
          onToast(`草稿已保存（v${pendingPublishVersion}），但发布失败：${(error as Error).message}`)
        }
        return
      }
      const { access_group_ids: _readOnlyAccessGroups, ...agentForm } = form
      const payload = { ...agentForm, summary: { ...form.summary, trigger: [['tokens', Number(form.summary?.trigger?.[0]?.[1] ?? 800_000)]] } }
      let response: any
      try {
        response = await api<any>(agentId ? `/api/admin/agents/${agentId}` : '/api/admin/agents', { method: agentId ? 'PUT' : 'POST', body: JSON.stringify(payload) })
      } catch (error) {
        onToast((error as Error).message)
        return
      }

      // Saving the draft increments the server version even if a later publish fails.
      // Keep that version so retrying does not submit the stale initial version.
      setAgentId(response.id)
      setForm((current: any) => ({ ...current, expected_version: response.version }))
      setCurrentVersion(response.version)

      if (publish) {
        try {
          const published = await api<any>(`/api/admin/agents/${response.id}/publish`, { method: 'POST', body: JSON.stringify({ expected_version: response.version }) })
          setCurrentVersion(published.version)
        } catch (error) {
          setPendingPublishVersion(response.version)
          onToast(`草稿已保存（v${response.version}），但发布失败：${(error as Error).message}`)
          return
        }
      }
      onSaved(publish)
    } finally {
      setSaving(false)
    }
  }
  // The Agent editor displays group relationships read-only. Membership is
  // managed from the Permission Groups page, which is the single edit entry.
  const availableAccessGroups = permissionGroups.filter((group) => group.group_type === 'agent_access' && group.enabled)
  const selectedAccessGroups = permissionGroups.filter((group) => group.group_type === 'agent_access' && form.access_group_ids.includes(group.id))
  return <><section className="resource-panel editor-page"><div className="editor-head"><Button type="text" className="back-button" onClick={onClose}>← 返回列表</Button><div><div className="eyebrow">{agentId ? 'EDIT AGENT' : 'NEW AGENT'}</div><h2>{agentId ? '编辑智能体' : '创建智能体'}</h2></div><div className="editor-actions"><Button className="ghost-button" onClick={() => save(false)} disabled={saving}><Save size={15} />保存草稿</Button><Button type="primary" className="primary" onClick={() => save(true)} disabled={saving}><Sparkles size={15} />保存并发布</Button></div></div><div className="editor-layout"><div className="editor-main"><FormCard><FormSection icon={Bot} title="身份与模型" body="这些参数会进入 create_deep_agent 的基础配置。" /><Form layout="vertical" className="admin-form"><div className="field-grid"><Form.Item label="智能体名称" htmlFor="agent-name" required><Input id="agent-name" value={form.name} onChange={(e) => update('name', e.target.value)} placeholder="例如：代码审查员" /></Form.Item><Form.Item label="图标" htmlFor="agent-icon"><AgentIconPicker id="agent-icon" value={form.icon} onChange={(value) => update('icon', value)} /></Form.Item></div><Form.Item label="一句话描述" htmlFor="agent-description"><Input id="agent-description" value={form.description} onChange={(e) => update('description', e.target.value)} placeholder="告诉用户它最擅长什么" /></Form.Item><Form.Item label="运行模型" htmlFor="agent-model" required><Select id="agent-model" aria-label="运行模型" style={{ width: '100%' }} value={form.model_id} onChange={(value) => update('model_id', value)} options={[{ value: '', label: <>选择一个已验证模型</> }, ...models.map((model) => ({ value: model.id, label: <>{model.display_name} · {model.model_name}</> }))]} /></Form.Item><Form.Item label="系统提示词" htmlFor="agent-system-prompt"><Input.TextArea id="agent-system-prompt" className="prompt-editor" value={form.system_prompt} onChange={(e) => update('system_prompt', e.target.value)} placeholder="定义这个智能体的角色、边界和工作方式…" rows={8} /></Form.Item></Form></FormCard><FormCard className="agent-access-card">
        <FormSection icon={LockKeyhole} title="智能体访问范围" body="设置谁可以发现并使用此智能体。" />
        <div className="agent-access-policy">
          <div className="agent-access-policy-copy"><label htmlFor="agent-access-mode">访问策略</label><p>{form.access_mode === 'public' ? '所有普通用户均可使用。' : '仅通过关联访问组获得授权的用户可使用。'}</p></div>
          <Select id="agent-access-mode" aria-label="访问策略" value={form.access_mode} onChange={(value) => update('access_mode', value)} options={[{ value: 'public', label: '所有用户可访问', disabled: form.access_group_ids.length > 0 }, { value: 'restricted', label: '仅授权用户可访问' }]} />
          {form.access_group_ids.length > 0 && <div className="agent-access-hint"><CircleHelp size={13} /><span>切换为所有用户可访问前，请先在权限组中移除关联。</span></div>}
        </div>
        <div className="agent-access-groups">
          <div className="agent-access-group-head"><div><strong>关联访问组</strong><span>{selectedAccessGroups.length} 个</span></div><Button type="text" className="agent-access-manage" onClick={() => onNavigate('permissions')}>管理权限组<ExternalLink size={13} /></Button></div>
          {selectedAccessGroups.length ? <div className="agent-access-group-list">{selectedAccessGroups.map((group) => <Tag className={`agent-access-group-tag${group.enabled ? '' : ' is-disabled'}`} key={group.id}><Users size={13} />{group.name}{group.enabled ? '' : '（已停用）'}</Tag>)}</div> : <p className="agent-access-empty">{form.access_mode === 'public' ? '当前对所有用户开放，无需关联访问组。' : '尚未关联访问组，普通用户暂时无法访问。请前往权限组管理添加关联。'}</p>}
        </div>
      </FormCard><AgentRuntimeFields form={form} update={update} />
      <FormCard><div className="permission-selection-head"><FormSection icon={Server} title="MCP 工具连接" body="只展示已注册的 Server；点击添加后可搜索选择，发布时仍会校验可用状态。" /><Button className="ghost-button" onClick={() => setPicker('mcps')}><Plus size={15} />添加 MCP</Button></div>{form.mcp_ids.length ? <div className="selected-resource-grid">{mcps.filter((mcp) => form.mcp_ids.includes(mcp.id)).map((mcp) => <div className="selected-resource-card compact agent-selected-resource" key={mcp.id}><span className="selected-resource-icon"><Server size={15} /></span><div className="permission-grant-copy"><strong>{mcp.name}</strong><small>{mcp.health_status === 'healthy' ? '健康' : mcp.health_status === 'error' ? '异常' : '待验证'} · {mcp.transport}</small></div><Button type="text" className="remove-resource-button agent-resource-remove" aria-label={'移除 MCP ' + mcp.name} title="移除 MCP" onClick={() => update('mcp_ids', form.mcp_ids.filter((id: string) => id !== mcp.id))}><Trash2 size={14} /></Button></div>)}</div> : <EmptySelection label="尚未添加 MCP Server" hint="点击添加，从已注册的 MCP Server 中选择。" />}</FormCard>
      <FormCard><div className="permission-selection-head"><FormSection icon={FileCode2} title="Skills 能力包" body="Deep Agents 会通过 SKILL.md 的渐进式披露按需加载能力。" /><Button className="ghost-button" onClick={() => setPicker('skills')}><Plus size={15} />添加 Skill</Button></div>{form.skill_ids.length ? <div className="selected-resource-grid">{skills.filter((skill) => form.skill_ids.includes(skill.id)).map((skill) => <div className="selected-resource-card compact agent-selected-resource" key={skill.id}><span className="selected-resource-icon"><FileCode2 size={15} /></span><div className="permission-grant-copy"><strong>{skill.name}</strong><small>v{skill.version} · {skill.validation_status === 'validated' ? '已校验' : skill.validation_status}</small></div><Button type="text" className="remove-resource-button agent-resource-remove" aria-label={'移除 Skill ' + skill.name} title="移除 Skill" onClick={() => update('skill_ids', form.skill_ids.filter((id: string) => id !== skill.id))}><Trash2 size={14} /></Button></div>)}</div> : <EmptySelection label="尚未添加 Skill" hint="点击添加，从已注册的 Skill 中选择。" />}</FormCard>
      <FormCard><FormSection icon={ShieldCheck} title="内置工具与执行策略" body="工具是否可用由当前智能体决定，与用户权限组无关；写入/删除默认需审核，命令执行默认禁用。文件操作仍限制在当前用户的 Workspace。" /><div className="agent-tool-policy-grid">{toolDefaults.map((tool) => <div className="agent-tool-policy-row" key={tool}><code>{tool}</code><Select aria-label={`${tool} 执行策略`} value={form.tool_policies[tool]?.mode || 'disabled'} onChange={(value) => update('tool_policies', { ...form.tool_policies, [tool]: { ...(form.tool_policies[tool] || {}), mode: value } })} options={[{ value: "auto", label: '自动执行' }, { value: "approval", label: '需人工批准' }, { value: "edit_approval", label: '批准前可编辑' }, { value: "disabled", label: '禁用' }]} /></div>)}</div></FormCard></div><aside className="editor-side"><StickyCard><div className="eyebrow">LIVE CONFIG</div><div className="preview-agent"><div className="agent-icon large"><AgentIcon value={form.icon} /></div><div><strong>{form.name || '未命名智能体'}</strong><span>{currentVersion ? `当前 v${currentVersion}` : '尚未保存'}</span></div></div><div className="config-summary"><span><Gauge size={14} />模型 <b>{models.find((m) => m.id === form.model_id)?.display_name || '未选择'}</b></span><span><Server size={14} />MCP <b>{form.mcp_ids.length} 个</b></span><span><FileCode2 size={14} />Skill <b>{form.skill_ids.length} 个</b></span><span><ShieldCheck size={14} />访问范围 <b>{form.access_mode === 'restricted' ? `${form.access_group_ids.length} 个访问组` : '所有用户'}</b></span><span><ShieldCheck size={14} />需审核 <b>{Object.values(form.tool_policies).filter((item: any) => item.mode !== 'auto' && item.mode !== 'disabled').length} 个工具</b></span></div><div className="notice small"><CircleHelp size={14} />发布前会校验模型、MCP、Skill 的可用状态。</div></StickyCard>{agentId && <AgentVersionHistory agentId={agentId} currentVersion={currentVersion ?? initial.version} onToast={onToast} />}</aside></div></section><MultiResourcePicker open={picker === 'mcps' || picker === 'skills'} title={picker === 'mcps' ? '添加 MCP Server' : '添加 Skill'} eyebrow="AGENT CONFIG / RESOURCES" options={picker === 'mcps' ? mcps.map((mcp) => ({ id: mcp.id, title: mcp.name, description: mcp.description || `${mcp.transport} · ${mcp.health_status === 'healthy' ? '健康' : '待验证'}` })) : skills.map((skill) => ({ id: skill.id, title: skill.name, description: skill.description || '暂无说明', secondary: `v${skill.version} · ${skill.validation_status}` }))} selected={picker === 'mcps' ? form.mcp_ids : form.skill_ids} onCancel={() => setPicker(null)} onConfirm={(value) => { update(picker === 'mcps' ? 'mcp_ids' : 'skill_ids', value); setPicker(null) }} /><MultiResourcePicker open={picker === 'agent-groups'} title="添加智能体访问组" eyebrow="AGENT CONFIG / ACCESS" options={availableAccessGroups.map((group) => ({ id: group.id, title: group.name, description: group.description || '智能体访问权限组' }))} selected={form.access_group_ids} onCancel={() => setPicker(null)} onConfirm={(value) => { update('access_group_ids', value); setPicker(null) }} /></>
}

type AgentVersion = { version: number; status: string; created_at: string; published_at: string | null; conversation_count: number; current: boolean }

function AgentVersionHistory({ agentId, currentVersion, onToast }: { agentId: string; currentVersion: number; onToast: (message: string) => void }) {
  const [versions, setVersions] = useState<AgentVersion[]>([])
  const [target, setTarget] = useState<AgentVersion | null>(null)
  const [step, setStep] = useState<1 | 2>(1)
  const [typedVersion, setTypedVersion] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => api<{ items: AgentVersion[] }>(`/api/admin/agents/${agentId}/versions`).then((data) => setVersions(data.items)).catch((error) => onToast((error as Error).message))
  useEffect(() => { void load() }, [agentId, currentVersion])
  const close = () => { if (busy) return; setTarget(null); setStep(1); setTypedVersion('') }
  const clean = async () => {
    if (!target || typedVersion !== `v${target.version}` || busy) return
    setBusy(true)
    try {
      const result = await api<{ migrated_conversations: number; target_version: number }>(`/api/admin/agents/${agentId}/versions/${target.version}`, { method: 'DELETE' })
      setTarget(null); setStep(1); setTypedVersion('')
      await load()
      onToast(`已清理 v${target.version}；${result.migrated_conversations} 个会话已迁移到 v${result.target_version}`)
    } catch (error) { onToast((error as Error).message) }
    finally { setBusy(false) }
  }
  return <><div className="version-history-card"><div className="eyebrow">VERSION HISTORY</div><h3>版本历史</h3><p>清理旧版本不会删除聊天记录或运行 checkpoint；关联会话会改用当前配置，旧配置不能恢复。</p>{versions.map((version) => <div className="version-history-row" key={version.version}><div><strong>v{version.version}</strong><span>{version.status === 'published' ? '已发布' : '草稿'} · {version.conversation_count} 个会话</span></div>{version.current ? <em>当前</em> : <Button danger type="text" className="danger-icon-button" onClick={() => { setTarget(version); setStep(1) }}><Trash2 size={14} />清理</Button>}</div>)}{!versions.length && <p className="muted">暂无版本记录</p>}</div>{target && <Modal open className="model-delete-modal version-clean-modal" width={560} title={<div><div className="eyebrow">AGENT VERSION / CLEANUP</div><h2 id="version-clean-title">{step === 1 ? `清理智能体 v${target.version}？` : '最后确认清理'}</h2></div>} onCancel={close} footer={null} maskClosable={!busy} keyboard={!busy} closable={!busy}>{step === 1 ? <><div className="notice delete-warning"><CircleAlert size={17} /><span>将 {target.conversation_count} 个绑定 v{target.version} 的会话迁移到当前配置 v{currentVersion}，并删除旧版本快照。聊天消息与 checkpoint 保留，但旧配置及回滚能力无法恢复。</span></div><div className="modal-footer"><Button className="ghost-button" onClick={close}>取消</Button><Button danger className="danger-button" onClick={() => setStep(2)}>继续 <ArrowUpRight size={15} /></Button></div></> : <><p className="delete-confirm-copy">请键入 <strong>v{target.version}</strong> 确认。此次清理会影响 {target.conversation_count} 个会话。</p><Form layout="vertical" className="admin-form"><Form.Item label="版本标识" htmlFor="version-clean-confirm" required><Input id="version-clean-confirm" autoFocus value={typedVersion} onChange={(event) => setTypedVersion(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void clean() }} placeholder={`v${target.version}`} /></Form.Item></Form><div className="modal-footer"><Button className="ghost-button" onClick={() => setStep(1)} disabled={busy}>返回</Button><Button danger className="danger-button" onClick={() => void clean()} disabled={typedVersion !== `v${target.version}` || busy}>{busy ? '正在迁移并清理…' : '迁移并清理'}<Trash2 size={15} /></Button></div></>}</Modal>}</>
}

function ModelsPanel({ onToast }: { onToast: (s: string) => void }) {
  const [items, setItems] = useState<Model[]>([])
  const [providers, setProviders] = useState<{ id: string; name: string }[]>([])
  const [editing, setEditing] = useState<any | null>(null)
  const [deleting, setDeleting] = useState<Model | null>(null)
  const load = () => api<{ items: Model[] }>('/api/admin/models').then((data) => setItems(data.items))
  useEffect(() => {
    load()
    api<{ items: { id: string; name: string }[] }>('/api/admin/providers').then((data) => setProviders(data.items))
  }, [])
  if (editing) return <ModelEditor initial={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); onToast('模型配置已保存') }} onToast={onToast} />
  const providerName = (id: string) => providers.find((provider) => provider.id === id)?.name || id
  return <section className="resource-panel"><PanelHeading eyebrow="MODEL REGISTRY" title="模型资源" body="每条模型资源独立管理；供应商是模型属性，不再套供应商折叠分组。" action={<Button type="primary" className="primary" onClick={() => setEditing({})}><Plus size={16} />添加模型</Button>} /><div className="toolbar"><span className="muted">{items.length} 条模型资源 · {items.filter((model) => model.enabled).length} 条可用</span></div><div className="resource-grid model-resource-grid">{items.map((model) => <ResourceCard className="model-resource-card" key={model.id}><div className="resource-card-top"><div className="model-provider"><div className="provider-logo">{providerName(model.provider).slice(0, 2).toUpperCase()}</div><span>{providerName(model.provider)}</span></div><StatusTag className={model.enabled ? 'published' : 'disabled'} color={model.enabled ? 'success' : 'default'}>{model.enabled ? '可用' : '已禁用'}</StatusTag></div><h3>{model.display_name}</h3><code className="model-id">{model.model_name}</code><div className="model-resource-meta"><span><KeyRound size={13} />{model.has_api_key ? '密钥已配置' : '未配置密钥'}</span><span title={model.base_url || '默认 Base URL'}>{model.base_url || '默认 Base URL'}</span></div><div className="card-actions"><Button className="ghost-button" onClick={() => setEditing(model)}><Settings2 size={14} />详情与测试</Button><Button danger type="text" className="danger-icon-button" aria-label={`删除 ${model.display_name}`} title="删除模型" onClick={() => setDeleting(model)}><Trash2 size={15} />删除</Button></div></ResourceCard>)}</div>{!items.length && <EmptyState icon={Gauge} title="还没有模型资源" body="添加供应商模型后，可在智能体配置中选择并测试。" />}{deleting && <ConfirmDeleteModel model={deleting} onCancel={() => setDeleting(null)} onDeleted={() => { setDeleting(null); load() }} onToast={onToast} />}</section>
}

function balanceToastMessage(data: any): string {
  if (!data?.supported) return data?.message || '该供应商暂不支持余额查询'
  const balances = Array.isArray(data.balances) ? data.balances : []
  if (!balances.length) return data.message || '余额接口未返回可展示的金额'
  const amounts = balances.map((item: any) => [item.currency, item.amount].filter(Boolean).join(' '))
  return `账户余额 · ${amounts.join('  /  ')}`
}

function ModelEditor({ initial, onClose, onSaved, onToast }: { initial: any; onClose: () => void; onSaved: () => void; onToast: (s: string) => void }) {
  const [providers, setProviders] = useState<any[]>([])
  const [form, setForm] = useState<any>({ model_id: initial?.id || undefined, provider: initial?.provider || 'deepseek', model_name: initial?.model_name || '', display_name: initial?.display_name || '', base_url: initial?.base_url || '', api_key: '', config: initial?.config || {}, enabled: initial?.enabled ?? true })
  const [models, setModels] = useState<any[]>([])
  const [testing, setTesting] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  useEffect(() => { api<{ items: any[] }>('/api/admin/providers').then((data) => setProviders(data.items)) }, [])
  const provider = providers.find((item) => item.id === form.provider)
  const setField = (patch: any) => {
    setForm((current: any) => ({ ...current, ...patch }))
    Object.keys(patch).forEach((key) => setErrors((current) => ({ ...current, [key]: '' })))
  }
  const validate = () => {
    const next: Record<string, string> = {}
    if (!form.display_name.trim()) next.display_name = '请输入显示名称'
    if (!form.model_name.trim()) next.model_name = '请输入模型 ID'
    setErrors(next)
    return Object.keys(next).length === 0
  }
  const save = async () => { if (!validate()) return; try { await api(initial?.id ? `/api/admin/models/${initial.id}` : '/api/admin/models', { method: initial?.id ? 'PUT' : 'POST', body: JSON.stringify(form) }); onSaved() } catch (e) { onToast((e as Error).message) } }
  const changeProvider = (providerId: string) => {
    const next = providers.find((item) => item.id === providerId)
    const { models_url: _modelsUrl, balance_url: _balanceUrl, ...providerConfig } = form.config || {}
    setField({ provider: providerId, base_url: next?.base_url || '', config: providerConfig })
  }
  const load = async () => { try { const data = await api<{ items: any[] }>('/api/admin/models/load', { method: 'POST', body: JSON.stringify(form) }); setModels(data.items) } catch (e) { onToast((e as Error).message) } }
  const test = async () => { if (!initial?.id) { onToast('请先保存模型后再测试'); return }; setTesting(true); try { const data = await api<any>(`/api/admin/models/${initial.id}/test`, { method: 'POST' }); onToast(`连通成功：${data.preview}`) } catch (e) { onToast((e as Error).message) } finally { setTesting(false) } }
  const queryBalance = async () => { if (!initial?.id) { onToast('请先保存模型后再查询余额'); return }; try { const data = await api<any>(`/api/admin/models/${initial.id}/balance`, { method: 'POST' }); onToast(balanceToastMessage(data)) } catch (e) { onToast((e as Error).message) } }
  return <section className="resource-panel editor-page"><div className="editor-head"><Button type="text" className="back-button" onClick={onClose}>← 返回列表</Button><div><div className="eyebrow">MODEL CONNECTION</div><h2>{initial?.id ? '模型详情与测试' : '添加模型'}</h2></div><div className="editor-actions"><Button className="ghost-button" onClick={test} disabled={testing}><TestTube2 size={15} />{testing ? '测试中…' : '连通性测试'}</Button><Button className="ghost-button" onClick={queryBalance}><Gauge size={15} />查询余额</Button><Button type="primary" className="primary" onClick={save}><Save size={15} />保存模型</Button></div></div><FormCard className="narrow-form"><FormSection icon={Gauge} title="供应商与模型" body="支持内置供应商，也支持 OpenAI 兼容自定义端点。" /><Form layout="vertical" className="admin-form"><Form.Item label="模型供应商" htmlFor="model-provider"><Select id="model-provider" aria-label="模型供应商" style={{ width: '100%' }} value={form.provider} onChange={(value) => changeProvider(value)} options={[...providers.map((item) => ({ value: item.id, label: <>{item.name}</> }))]} /></Form.Item><Form.Item label="显示名称" htmlFor="model-display-name" required validateStatus={errors.display_name ? 'error' : undefined} help={errors.display_name}><Input id="model-display-name" value={form.display_name} onChange={(e) => setField({ display_name: e.target.value })} placeholder="例如：DeepSeek V3" /></Form.Item><Form.Item label="模型 ID" htmlFor="model-name" required validateStatus={errors.model_name ? 'error' : undefined} help={errors.model_name}><div className="input-action"><Input id="model-name" value={form.model_name} onChange={(e) => setField({ model_name: e.target.value })} placeholder="例如：deepseek-chat" /><Button className="ghost-button" onClick={load}><RefreshCw size={14} />加载模型</Button></div></Form.Item>{models.length > 0 && <div className="model-suggestions">{models.map((item) => <Button key={item.id} onClick={() => setField({ model_name: item.id })}>{item.id}</Button>)}</div>}<Form.Item label="Base URL" htmlFor="model-base-url"><Input id="model-base-url" value={form.base_url} onChange={(e) => setField({ base_url: e.target.value })} placeholder={provider?.base_url || 'https://api.example.com/v1'} /></Form.Item><Form.Item label="模型列表接口（可选）" htmlFor="model-models-url"><Input id="model-models-url" value={form.config.models_url ?? ''} onChange={(e) => setField({ config: { ...form.config, models_url: e.target.value } })} placeholder="默认使用 Base URL/models；百炼可填地域接口" /><small>用于厂商原生模型目录接口；留空时使用 OpenAI 兼容的 /models。</small></Form.Item><Form.Item label="API Key" htmlFor="model-api-key"><Input.Password id="model-api-key" value={form.api_key} onChange={(e) => setField({ api_key: e.target.value })} placeholder={initial?.has_api_key ? '已配置，留空则保持不变' : '粘贴供应商 API Key'} autoComplete="new-password" /><small>API Key 会在服务端加密保存，不会回显；编辑已有模型时留空表示沿用原 Key。</small></Form.Item><Form.Item label="余额接口（可选）" htmlFor="model-balance-url"><Input id="model-balance-url" value={form.config.balance_url ?? ''} onChange={(e) => setField({ config: { ...form.config, balance_url: e.target.value } })} placeholder="仅填写供应商官方提供的 GET 接口" /><small>没有公开余额 API 的厂商请留空；页面会明确提示到控制台查询。</small></Form.Item><div className="field-grid"><Form.Item label="Temperature" htmlFor="model-temperature"><Input id="model-temperature" type="number" value={form.config.temperature ?? 0} onChange={(e) => setField({ config: { ...form.config, temperature: Number(e.target.value) } })} min="0" max="2" step="0.1" /></Form.Item><Form.Item label="Timeout (秒)" htmlFor="model-timeout"><Input id="model-timeout" type="number" value={form.config.timeout ?? 120} onChange={(e) => setField({ config: { ...form.config, timeout: Number(e.target.value) } })} min="1" max="600" /></Form.Item></div></Form></FormCard></section>
}

function McpPanel({ onToast }: { onToast: (s: string) => void }) { const [items, setItems] = useState<Mcp[]>([]); const [editing, setEditing] = useState<any | null>(null); const load = () => api<{ items: Mcp[] }>('/api/admin/mcps').then((data) => setItems(data.items)); useEffect(() => { load() }, []); if (editing) return <McpEditor initial={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); onToast('MCP 配置已保存') }} onToast={onToast} />; return <section className="resource-panel"><PanelHeading eyebrow="MCP REGISTRY" title="MCP 工具连接" body="通过官方 LangChain MCP Adapter，把外部工具安全纳入 Deep Agent。" action={<Button type="primary" className="primary" onClick={() => setEditing({})}><Plus size={16} />添加 MCP</Button>} /><div className="resource-grid">{items.map((mcp) => <ResourceCard key={mcp.id}><div className="resource-card-top"><div className="provider-logo mcp-logo"><Server size={17} /></div><StatusTag className={mcp.health_status === 'healthy' ? 'published' : mcp.health_status === 'error' ? 'disabled' : 'draft'} color={mcp.health_status === 'healthy' ? 'success' : mcp.health_status === 'error' ? 'error' : 'processing'}>{mcp.health_status === 'healthy' ? '健康' : mcp.health_status === 'error' ? '异常' : '待验证'}</StatusTag></div><h3>{mcp.name}</h3><p>{mcp.endpoint || mcp.command || '未配置连接地址'}</p><div className="card-meta"><span>{mcp.transport}</span><span>{Object.keys(mcp.tools || {}).length} 个工具</span><span>{mcp.timeout_ms}ms</span></div><div className="card-actions"><Button className="ghost-button" onClick={() => setEditing(mcp)}><Settings2 size={14} />详情</Button><Button type="text" className="icon-button" onClick={async () => { try { await api(`/api/admin/mcps/${mcp.id}/discover`, { method: 'POST' }); load(); onToast('工具发现成功') } catch (e) { onToast((e as Error).message) } }}><TestTube2 size={15} /></Button></div></ResourceCard>)}</div></section> }
function McpEditor({ initial, onClose, onSaved, onToast }: { initial: any; onClose: () => void; onSaved: () => void; onToast: (s: string) => void }) {
  const [form, setForm] = useState<any>({ name: initial?.name || '', transport: initial?.transport || 'http', endpoint: initial?.endpoint || '', command: initial?.command || '', args: initial?.args || [], timeout_ms: initial?.timeout_ms || 30000, headers: initial?.headers || {}, enabled: initial?.enabled ?? true })
  const [tools, setTools] = useState<any[]>(Object.values(initial?.tools || {}))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const setField = (patch: any) => { setForm((current: any) => ({ ...current, ...patch })); Object.keys(patch).forEach((key) => setErrors((current) => ({ ...current, [key]: '' }))) }
  const validate = () => {
    const next: Record<string, string> = {}
    if (!form.name.trim()) next.name = '请输入 Server 名称'
    if (form.transport === 'stdio' && !form.command.trim()) next.command = '请输入 Command'
    if (form.transport !== 'stdio' && !form.endpoint.trim()) next.endpoint = '请输入 Server URL'
    if (Number(form.timeout_ms) < 1000 || Number(form.timeout_ms) > 300000) next.timeout_ms = '超时时间需在 1000 到 300000 毫秒之间'
    setErrors(next)
    return Object.keys(next).length === 0
  }
  const save = async () => { if (!validate()) return; try { await api(initial?.id ? `/api/admin/mcps/${initial.id}` : '/api/admin/mcps', { method: initial?.id ? 'PUT' : 'POST', body: JSON.stringify(form) }); onSaved() } catch (e) { onToast((e as Error).message) } }
  const discover = async () => { if (!initial?.id) { onToast('请先保存 MCP 后再验证'); return }; try { const data = await api<any>(`/api/admin/mcps/${initial.id}/discover`, { method: 'POST' }); setTools(Object.values(data.tools || {})); onToast(`发现 ${data.count} 个工具`) } catch (e) { onToast((e as Error).message) } }
  return <section className="resource-panel editor-page"><div className="editor-head"><Button type="text" className="back-button" onClick={onClose}>← 返回列表</Button><div><div className="eyebrow">MCP CONNECTION</div><h2>{initial?.id ? 'MCP 详情与验证' : '添加 MCP Server'}</h2></div><div className="editor-actions"><Button className="ghost-button" onClick={discover} disabled={!initial?.id}><TestTube2 size={15} />发现工具</Button><Button type="primary" className="primary" onClick={save}><Save size={15} />保存连接</Button></div></div><div className="editor-layout"><div className="editor-main"><FormCard className="narrow-form"><FormSection icon={Server} title="连接参数" body="支持 HTTP / Streamable HTTP / SSE / stdio；运行时会在 Agent 构建时加载。" /><Form layout="vertical" className="admin-form"><Form.Item label="Server 名称" htmlFor="mcp-name" required validateStatus={errors.name ? 'error' : undefined} help={errors.name}><Input id="mcp-name" value={form.name} onChange={(e) => setField({ name: e.target.value })} placeholder="例如：docs-langchain" /></Form.Item><Form.Item label="传输方式" htmlFor="mcp-transport"><Select id="mcp-transport" aria-label="传输方式" style={{ width: '100%' }} value={form.transport} onChange={(value) => setField({ transport: value })} options={[{ value: "http", label: <>Streamable HTTP</> }, { value: "sse", label: <>SSE</> }, { value: "stdio", label: <>stdio</> }]} /></Form.Item>{form.transport === 'stdio' ? <><Form.Item label="Command" htmlFor="mcp-command" required validateStatus={errors.command ? 'error' : undefined} help={errors.command}><Input id="mcp-command" value={form.command} onChange={(e) => setField({ command: e.target.value })} placeholder="python" /></Form.Item><Form.Item label="Args" htmlFor="mcp-args"><Input id="mcp-args" value={form.args.join(' ')} onChange={(e) => setField({ args: e.target.value.split(' ').filter(Boolean) })} placeholder="server.py" /></Form.Item></> : <Form.Item label="Server URL" htmlFor="mcp-endpoint" required validateStatus={errors.endpoint ? 'error' : undefined} help={errors.endpoint}><Input id="mcp-endpoint" value={form.endpoint} onChange={(e) => setField({ endpoint: e.target.value })} placeholder="https://example.com/mcp" /></Form.Item>}<Form.Item label="超时时间（毫秒）" htmlFor="mcp-timeout" validateStatus={errors.timeout_ms ? 'error' : undefined} help={errors.timeout_ms}><Input id="mcp-timeout" type="number" value={form.timeout_ms} onChange={(e) => setField({ timeout_ms: Number(e.target.value) })} min="1000" max="300000" /></Form.Item></Form></FormCard></div><aside className="editor-side"><StickyCard><div className="eyebrow">DISCOVERED TOOLS</div>{tools.length ? <div className="tool-list">{tools.map((tool: any) => <div className="tool-list-row" key={tool.name}><div><strong>{tool.name}</strong><span>{tool.description || '无描述'}</span></div><Check size={15} /></div>)}</div> : <EmptyState icon={WandSparkles} title="尚未发现工具" body="保存后点击发现工具，查看 schema 与健康状态。" />}</StickyCard></aside></div></section>
}

function SkillUpload({ onToast, onDone }: { onToast: (s: string) => void; onDone: () => void }) {
  const [uploading, setUploading] = useState(false)
  const upload = async (file: RcFile) => {
    if (uploading) return AntUpload.LIST_IGNORE
    if (!file.name.toLowerCase().endsWith('.zip')) {
      onToast('请选择 ZIP 格式的 Skill 文件')
      return AntUpload.LIST_IGNORE
    }
    const name = file.name.replace(/\.zip$/i, '').replace(/[^\w\u4e00-\u9fff -]/g, '').trim()
    if (!name) { onToast('ZIP 文件名无法生成 Skill 名称'); return AntUpload.LIST_IGNORE }
    const form = new FormData()
    form.append('file', file)
    form.append('name', name)
    setUploading(true)
    try { await api('/api/admin/skills/upload', { method: 'POST', headers: {}, body: form }); onToast('Skill ZIP 已上传并校验'); onDone() }
    catch (e) { onToast((e as Error).message) }
    finally { setUploading(false) }
    return AntUpload.LIST_IGNORE
  }
  return <AntUpload accept=".zip,application/zip" showUploadList={false} beforeUpload={upload}><Button className="ghost-button" disabled={uploading}><UploadIcon size={15} />{uploading ? '上传中…' : '上传 ZIP'}</Button></AntUpload>
}

function SkillsPanel({ onToast }: { onToast: (s: string) => void }) { const [items, setItems] = useState<Skill[]>([]); const [editing, setEditing] = useState<any | null>(null); const load = () => api<{ items: Skill[] }>('/api/admin/skills').then((data) => setItems(data.items)); useEffect(() => { load() }, []); if (editing) return <SkillEditor initial={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); onToast('Skill 已保存') }} onToast={onToast} />; return <section className="resource-panel"><PanelHeading eyebrow="SKILL LIBRARY" title="Skill 能力包" body="用标准 SKILL.md 把领域知识、触发条件和工作步骤交给 Deep Agents。" action={<div className="top-actions"><SkillUpload onToast={onToast} onDone={load} /><Button type="primary" className="primary" onClick={() => setEditing({})}><Plus size={16} />创建 Skill</Button></div>} /><div className="resource-grid">{items.map((skill) => { const description = skill.description || '暂无简介'; return <ResourceCard key={skill.id}><div className="resource-card-top"><div className="provider-logo skill-logo"><FileCode2 size={17} /></div><StatusTag className={skill.validation_status === 'valid' ? 'published' : 'draft'} color={skill.validation_status === 'valid' ? 'success' : 'processing'}>{skill.validation_status === 'valid' ? '已校验' : '待校验'}</StatusTag></div><h3>{skill.name}</h3><Tooltip title={description} placement="top" color="#fff" classNames={{ root: 'skill-description-tooltip' }} styles={{ container: { maxWidth: 360, padding: '9px 12px', color: '#526174', background: '#fff', border: '1px solid #dfe5ef', borderRadius: 8, boxShadow: '0 8px 24px rgb(38 52 77 / 14%)', lineHeight: 1.6 } }}><p className="skill-description">{description}</p></Tooltip><div className="card-meta"><span>v{skill.version}</span><span>{skill.path}</span></div><div className="card-actions"><Button className="ghost-button" onClick={async () => { const detail = await api<any>(`/api/admin/skills/${skill.id}`); setEditing(detail) }}><ExternalLink size={14} />查看详情</Button></div></ResourceCard> })}</div></section> }

function SkillEditor({ initial, onClose, onSaved, onToast }: { initial: any; onClose: () => void; onSaved: () => void; onToast: (s: string) => void }) {
  const [form, setForm] = useState<any>({ name: initial?.name || '', path: initial?.path || '', description: initial?.description || '', trigger: initial?.trigger || '', version: initial?.version || '1.0.0', content: initial?.content || '---\nname: my-skill\ndescription: Describe when this skill should be used.\n---\n\n# Skill\n\n## Overview\n\nDescribe the capability.\n\n## Instructions\n\n1. First step\n2. Second step\n' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const setField = (patch: any) => { setForm((current: any) => ({ ...current, ...patch })); Object.keys(patch).forEach((key) => setErrors((current) => ({ ...current, [key]: '' }))) }
  const validate = () => {
    const next: Record<string, string> = {}
    if (!form.name.trim()) next.name = '请输入 Skill 名称'
    if (!form.version.trim()) next.version = '请输入版本'
    if (!form.content.trim()) next.content = '请输入 SKILL.md 内容'
    setErrors(next)
    return Object.keys(next).length === 0
  }
  const save = async () => { if (!validate()) return; try { await api('/api/admin/skills', { method: 'POST', body: JSON.stringify(form) }); onSaved() } catch (e) { onToast((e as Error).message) } }
  return <section className="resource-panel editor-page"><div className="editor-head"><Button type="text" className="back-button" onClick={onClose}>← 返回列表</Button><div><div className="eyebrow">SKILL DOCUMENT</div><h2>{initial?.id ? 'Skill 详情' : '创建 Skill'}</h2></div><div className="editor-actions"><Button type="primary" className="primary" onClick={save}><Save size={15} />保存 Skill</Button></div></div><FormCard className="skill-editor-card"><FormSection icon={FileCode2} title="Skill 内容" body="保存后会在项目 skills/ 下形成受保护的 SKILL.md，并参与 Agent 的渐进式加载。" /><Form layout="vertical" className="admin-form"><div className="field-grid"><Form.Item label="Skill 名称" htmlFor="skill-name" required validateStatus={errors.name ? 'error' : undefined} help={errors.name}><Input id="skill-name" value={form.name} onChange={(e) => setField({ name: e.target.value })} placeholder="例如：python-testing" /></Form.Item><Form.Item label="版本" htmlFor="skill-version" required validateStatus={errors.version ? 'error' : undefined} help={errors.version}><Input id="skill-version" value={form.version} onChange={(e) => setField({ version: e.target.value })} /></Form.Item></div><Form.Item label="简介" htmlFor="skill-description"><Input id="skill-description" value={form.description} onChange={(e) => setField({ description: e.target.value })} /></Form.Item><Form.Item label="触发条件" htmlFor="skill-trigger"><Input id="skill-trigger" value={form.trigger} onChange={(e) => setField({ trigger: e.target.value })} placeholder="用户要求编写或修复 Python 测试时" /></Form.Item><Form.Item label="SKILL.md Markdown" htmlFor="skill-content" required validateStatus={errors.content ? 'error' : undefined} help={errors.content}><Input.TextArea id="skill-content" className="skill-editor" value={form.content} onChange={(e) => setField({ content: e.target.value })} rows={24} spellCheck={false} /></Form.Item></Form></FormCard></section>
}

function PanelHeading({ eyebrow, title, body, action }: { eyebrow: string; title: string; body: string; action?: React.ReactNode }) { return <div className="panel-heading"><div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2><p>{body}</p></div>{action}</div> }
function FormSection({ icon: Icon, title, body }: { icon: any; title: string; body: string }) { return <div className="form-section"><div className="section-icon"><Icon size={17} /></div><div><h3>{title}</h3><p>{body}</p></div></div> }
function ToggleCard({ checked, onClick, icon: Icon, title, body }: { checked: boolean; onClick: () => void; icon: any; title: string; body: string }) { return <Button type="text" aria-pressed={checked} className={`toggle-card ${checked ? 'checked' : ''}`} onClick={onClick}><div className="toggle-card-icon"><Icon size={16} /></div><div><strong>{title}</strong><span>{body}</span></div>{checked ? <Check size={16} /> : <Plus size={16} />}</Button> }
