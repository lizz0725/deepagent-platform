import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chartOption, parseChart, validateMermaid } from '../src/visualization-spec.ts'

const fixture = { type: 'line', title: '趋势', xField: 'date', series: [{ field: 'price', name: '价格' }], data: [{ date: '2026-01', price: 10 }, { date: '2026-02', price: null }, { date: '2026-03', price: 20 }], timeline: true }
test('trend preserves missing data, names and timeline subsets', () => {
  const spec = parseChart(JSON.stringify(fixture))
  const option = chartOption(spec, 2)
  assert.deepEqual(option.series[0].data, [10, null])
  assert.equal(option.series[0].connectNulls, false)
  assert.equal(option.tooltip.renderMode, 'richText')
  assert.deepEqual(option.dataZoom, [{ type: 'inside' }])
})
test('rejects invalid data and executable or unrestricted configuration', () => {
  for (const bad of [{ ...fixture, formatter: 'alert(1)' }, { ...fixture, data: [{ date: 'Jan', price: '10' }] }, { ...fixture, data: [{ date: 'Jan', price: Infinity }] }, { ...fixture, series: [] }, { ...fixture, type: 'custom' }, { ...fixture, data: [{ price: 10 }] }, { ...fixture, data: Array(2001).fill({ date: 'Jan', price: 1 }) }]) assert.throws(() => parseChart(bad))
})
test('pie and scatter enforce appropriate numeric fields', () => {
  const pie = parseChart({ ...fixture, type: 'pie', data: [{ date: 'A', price: 4 }] })
  assert.deepEqual(chartOption(pie).series[0].data, [{ name: 'A', value: 4 }])
  assert.throws(() => parseChart({ ...pie, data: [{ date: 'A', price: -1 }] }))
  assert.throws(() => parseChart({ ...fixture, type: 'scatter' }))
  const scatter = parseChart({ ...fixture, type: 'scatter', data: [{ date: 1, price: 2 }] })
  assert.deepEqual(chartOption(scatter).series[0].data, [[1, 2]])
})
test('area and bar produce the selected chart types', () => {
  assert.deepEqual(chartOption(parseChart({ ...fixture, type: 'area' })).series[0].areaStyle, {})
  assert.equal(chartOption(parseChart({ ...fixture, type: 'bar' })).series[0].type, 'bar')
})
test('Mermaid allows diagrams but refuses security overrides and oversized input', () => {
  assert.equal(validateMermaid('flowchart LR\n A[开始] --> B[结束]'), 'flowchart LR\n A[开始] --> B[结束]')
  for (const code of ['', '%%{init: {"securityLevel":"loose"}}%%\nflowchart LR\nA-->B', '---\nconfig:\n  securityLevel: loose\n---\nflowchart LR\nA-->B', 'flowchart LR\nclick A callback', 'x'.repeat(40001)]) assert.throws(() => validateMermaid(code))
})
