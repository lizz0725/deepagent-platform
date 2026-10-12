import { test } from 'node:test'
import assert from 'node:assert/strict'
import { interruptValue, isApproval, questionDetails } from '../src/chat-interrupt.ts'

test('AG-UI LangGraph raw question retains actual options instead of the transport reason', () => {
  const raw = { type: 'question', question: '接下来怎么走', options: [{ label: '趋势分析', value: 'trend', description: '按时间分析' }], allow_custom: false }
  const value = interruptValue({ reason: 'langgraph:interrupt', metadata: { langgraph: { raw } } })
  assert.equal(value, raw)
  assert.equal(isApproval(value), false)
  assert.deepEqual(questionDetails(value), { question: raw.question, options: [{ value: 'trend', label: '趋势分析', description: '按时间分析' }], multiple: false, allowCustom: false })
})

test('only explicit tool action requests become approvals; unknown prompts allow answering', () => {
  assert.equal(isApproval({ action_requests: [{ name: 'delete', args: {} }] }), true)
  assert.equal(isApproval('请选择下一步'), false)
  assert.equal(questionDetails('请选择下一步').question, '请选择下一步')
  assert.equal(questionDetails({ options: [], allow_custom: false }).allowCustom, true)
})

test('question options preserve IDs, descriptions and multiple selection policy', () => {
  assert.deepEqual(questionDetails({ multiple: true, options: ['A', { id: 'b', text: 'B' }, { value: 3, label: 'C' }] }).options.map(option => option.value), ['A', 'b', '3'])
  assert.equal(questionDetails({ multiple: true }).multiple, true)
  assert.equal(interruptValue({ metadata: { langGraph: { value: { type: 'question' } } } }).type, 'question')
})
