import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conversationTurns, mergeTextMessage } from '../src/chat-text.ts'

test('separate AG-UI messages retain all previous charts including late end events', () => {
  const first = '```chart\n{"type":"line"}\n```'
  const second = '```chart\n{"type":"bar"}\n```'
  let state = mergeTextMessage({ content: '' }, 'first', first)
  state = mergeTextMessage(state, 'second', second)
  state = mergeTextMessage(state, 'first', first)
  assert.equal(state.content, first + '\n\n' + second)
  assert.equal(state.textParts.length, 2)
})

test('per-message cumulative buffers replace their own text without duplication', () => {
  const initial = { content: '', pending: true }
  let state = mergeTextMessage(initial, 'one', 'hello')
  state = mergeTextMessage(state, 'one', 'hello world')
  assert.equal(state.content, 'hello world')
  assert.equal(state.pending, true)
  assert.equal(initial.content, '')
})

test('resumed runs preserve existing history and accumulated text parts', () => {
  let state = mergeTextMessage({ content: 'existing history' }, 'new', 'continued')
  state = mergeTextMessage(state, 'next', 'completed')
  assert.equal(state.content, 'existing history\n\ncontinued\n\ncompleted')
})

 test('turn previews group interrupted continuation and tools under the user question', () => {
  const turns = conversationTurns([{role:'user',content:'first'}, {role:'agent',content:'before interrupt'}, {role:'agent',content:'after interrupt'}, {role:'user',content:'second'}, {role:'agent',content:''}])
  assert.deepEqual(turns, [{index:0,question:'first',answer:'before interrupt\nafter interrupt'}, {index:3,question:'second',answer:''}])
})
