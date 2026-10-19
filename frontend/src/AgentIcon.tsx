import { Select } from 'antd'
import {
  Bot, Sparkles, Brain, MessageSquare, Code2, Terminal, FileText, Search,
  ChartColumn, Database, BookOpen, GraduationCap, PenTool, Languages,
  Lightbulb, ShieldCheck, FlaskConical, Palette, Globe, Workflow,
  Briefcase, HeartHandshake, Calculator, Rocket,
} from 'lucide-react'

// Stable short IDs fit the existing eight-character icon field.
const agentIcons = [
  { value: 'ui:bot', label: '机器人', keywords: 'bot robot assistant', icon: Bot },
  { value: 'ui:star', label: '灵感星光', keywords: 'sparkles star', icon: Sparkles },
  { value: 'ui:brain', label: '智能思考', keywords: 'brain thinking', icon: Brain },
  { value: 'ui:chat', label: '对话助手', keywords: 'chat message', icon: MessageSquare },
  { value: 'ui:code', label: '代码开发', keywords: 'code developer', icon: Code2 },
  { value: 'ui:term', label: '命令终端', keywords: 'terminal shell', icon: Terminal },
  { value: 'ui:file', label: '文档处理', keywords: 'file document', icon: FileText },
  { value: 'ui:find', label: '搜索研究', keywords: 'search research', icon: Search },
  { value: 'ui:chart', label: '数据图表', keywords: 'chart analysis', icon: ChartColumn },
  { value: 'ui:data', label: '数据库', keywords: 'database', icon: Database },
  { value: 'ui:book', label: '知识阅读', keywords: 'book reading', icon: BookOpen },
  { value: 'ui:learn', label: '学习教育', keywords: 'education learn', icon: GraduationCap },
  { value: 'ui:write', label: '写作创作', keywords: 'write pen', icon: PenTool },
  { value: 'ui:lang', label: '语言翻译', keywords: 'language translate', icon: Languages },
  { value: 'ui:idea', label: '创意建议', keywords: 'idea lightbulb', icon: Lightbulb },
  { value: 'ui:safe', label: '安全审核', keywords: 'security shield', icon: ShieldCheck },
  { value: 'ui:lab', label: '科学实验', keywords: 'science lab', icon: FlaskConical },
  { value: 'ui:art', label: '设计艺术', keywords: 'design art palette', icon: Palette },
  { value: 'ui:web', label: '网络资讯', keywords: 'web globe', icon: Globe },
  { value: 'ui:flow', label: '工作流程', keywords: 'workflow automation', icon: Workflow },
  { value: 'ui:work', label: '办公商务', keywords: 'work business', icon: Briefcase },
  { value: 'ui:help', label: '服务支持', keywords: 'help support', icon: HeartHandshake },
  { value: 'ui:calc', label: '数学计算', keywords: 'math calculator', icon: Calculator },
  { value: 'ui:ship', label: '探索执行', keywords: 'rocket launch', icon: Rocket },
]

export function AgentIcon({ value, size = 20 }: { value?: string; size?: number }) {
  const entry = agentIcons.find((item) => item.value === value)
  if (entry) {
    const Icon = entry.icon
    return <Icon size={size} strokeWidth={1.8} aria-hidden="true" />
  }
  return <>{value?.startsWith('ui:') ? '✦' : value || '✦'}</>
}

export function AgentIconPicker({ id, value, onChange }: { id?: string; value: string; onChange: (value: string) => void }) {
  const options = agentIcons.map((entry) => ({
    value: entry.value,
    label: <span className="agent-icon-option"><AgentIcon value={entry.value} size={18} /><span>{entry.label}</span></span>,
    searchText: `${entry.label} ${entry.keywords}`,
  }))
  if (value && !agentIcons.some((entry) => entry.value === value)) {
    options.unshift({ value, label: <span className="agent-icon-option"><AgentIcon value={value} size={18} /><span>当前图标</span></span>, searchText: '当前图标 emoji' })
  }
  return <Select id={id} aria-label="智能体图标" className="agent-icon-picker" showSearch={{ filterOption: (input, option) => Boolean(option?.searchText.toLowerCase().includes(input.toLowerCase())) }} value={value} onChange={onChange} options={options} placeholder="选择图标" />
}
