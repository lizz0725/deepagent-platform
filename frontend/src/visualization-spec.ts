import { z } from 'zod'
import type { EChartsOption } from 'echarts'

const scalar = z.union([z.string().max(500), z.number().finite(), z.null()])
export const chartSchema = z.object({
  type: z.enum(['line', 'area', 'bar', 'pie', 'scatter']),
  title: z.string().max(200).optional(),
  xField: z.string().min(1).max(100),
  series: z.array(z.object({ field: z.string().min(1).max(100), name: z.string().max(100).optional() }).strict()).min(1).max(8),
  data: z.array(z.record(z.string().max(100), scalar)).min(1).max(2000),
  xLabel: z.string().max(100).optional(),
  yLabel: z.string().max(100).optional(),
  source: z.string().max(1000).optional(),
  timeline: z.boolean().optional(),
}).strict().superRefine((spec, ctx) => {
  if (spec.type === 'pie' && spec.series.length !== 1) ctx.addIssue({ code: 'custom', message: '饼图需要一个数值系列' })
  if (new Set(spec.series.map(s => s.field)).size !== spec.series.length) ctx.addIssue({ code: 'custom', message: '系列字段不能重复' })
  for (const row of spec.data) {
    const x = row[spec.xField]
    if (typeof x !== 'string' && typeof x !== 'number') ctx.addIssue({ code: 'custom', message: '每行必须包含横轴字段' })
    if (spec.type === 'scatter' && typeof x !== 'number') ctx.addIssue({ code: 'custom', message: '散点图横轴必须是数值' })
    for (const s of spec.series) {
      const y = row[s.field]
      if (typeof y !== 'number' && y !== null) ctx.addIssue({ code: 'custom', message: '系列值必须是数值或 null' })
      if (spec.type === 'pie' && (y === null || typeof y === 'number' && y < 0)) ctx.addIssue({ code: 'custom', message: '饼图值必须是非负数' })
    }
  }
})
export type ChartSpec = z.infer<typeof chartSchema>

export function parseChart(value: unknown): ChartSpec {
  if (typeof value === 'string') {
    if (value.length > 250000) throw new Error('图表数据过大')
    value = JSON.parse(value)
  }
  return chartSchema.parse(value)
}

export function chartOption(spec: ChartSpec, count = spec.data.length): EChartsOption {
  const rows = spec.data.slice(0, count)
  const base: EChartsOption = {
    animationDuration: 300,
    tooltip: { trigger: spec.type === 'pie' || spec.type === 'scatter' ? 'item' : 'axis', renderMode: 'richText', confine: true },
    legend: { type: 'scroll', top: 0 },
    aria: { enabled: true },
  }
  if (spec.type === 'pie') return { ...base, series: [{ type: 'pie', radius: ['25%', '65%'], top: 30, data: rows.map(row => ({ name: String(row[spec.xField]), value: row[spec.series[0].field] as number })) }] }
  return {
    ...base,
    grid: { top: 50, bottom: 75, left: 65, right: 30, outerBounds: { top: 35, bottom: 60, left: 10, right: 10 } },
    xAxis: { type: spec.type === 'scatter' ? 'value' : 'category', name: spec.xLabel, data: spec.type === 'scatter' ? undefined : rows.map(row => String(row[spec.xField])) },
    yAxis: { type: 'value', name: spec.yLabel },
    dataZoom: [{ type: 'inside' }, { type: 'slider', bottom: 12 }],
    series: spec.series.map(s => ({ name: s.name || s.field, type: spec.type === 'area' ? 'line' : spec.type, areaStyle: spec.type === 'area' ? {} : undefined, connectNulls: false, data: rows.map(row => spec.type === 'scatter' ? [row[spec.xField], row[s.field]] : row[s.field]) })),
  } as EChartsOption
}

export function validateMermaid(code: string) {
  if (code.length > 40000) throw new Error('图形定义过长')
  if (/%%\s*\{|^\s*---|^\s*click\s/im.test(code)) throw new Error('不支持图形配置指令或点击脚本')
  if (!code.trim()) throw new Error('图形定义为空')
  return code
}
