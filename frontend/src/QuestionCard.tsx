import { useState } from 'react'
import { Button, Card, Checkbox, Input, Radio, Tag } from 'antd'
import { CircleHelp } from 'lucide-react'
import { questionDetails } from './chat-interrupt'

export function QuestionCard({ value, message, resolved, busy, onAnswer }: {
  value: unknown; message?: string; resolved?: boolean; busy: boolean;
  onAnswer: (answer: { selected: string | string[]; custom?: string }) => void
}) {
  const details = questionDetails(value, message)
  const [selected, setSelected] = useState<string[]>([])
  const [custom, setCustom] = useState('')
  const answer = custom.trim()
  const optionNodes = details.options.map(option => {
    const label = <div className="question-option-label"><strong>{option.label}</strong>{option.description && <span>{option.description}</span>}</div>
    const className = `question-option ${selected.includes(option.value) ? 'selected' : ''}`
    return details.multiple ? <Checkbox className={className} key={option.value} value={option.value}>{label}</Checkbox> : <Radio className={className} key={option.value} value={option.value}>{label}</Radio>
  })
  return <Card className="interrupt-card question-card" styles={{ body: { padding: 0 } }}><div className="question-header"><div className="question-heading"><CircleHelp size={16} /><strong>请回答智能体的问题</strong></div>{!resolved && details.options.length > 0 && <Tag className="question-mode">{details.multiple ? '可多选' : '单选'}</Tag>}</div><p className="question-prompt">{details.question}</p>{resolved ? <em>已提交回答</em> : <>
    {details.options.length > 0 && (details.multiple ? <Checkbox.Group className="question-options" value={selected} disabled={busy} onChange={values => { setSelected(values.map(String)); setCustom('') }}>{optionNodes}</Checkbox.Group> : <Radio.Group className="question-options" value={selected[0]} disabled={busy} onChange={event => { setSelected([event.target.value]); setCustom('') }}>{optionNodes}</Radio.Group>)}
    {details.allowCustom && <Input.TextArea aria-label="自定义回答" value={custom} disabled={busy} onChange={event => { setCustom(event.target.value); if (event.target.value.trim()) setSelected([]) }} placeholder={details.options.length ? '也可以输入其他回答…' : '输入回答…'} autoSize={{ minRows: 1, maxRows: 4 }} />}
    <div className="interrupt-actions"><Button type="primary" disabled={busy || (!answer && !selected.length)} onClick={() => onAnswer(answer ? { selected: details.multiple ? [] : '', custom: answer } : { selected: details.multiple ? selected : selected[0] })}>提交回答</Button></div>
  </>}</Card>
}
