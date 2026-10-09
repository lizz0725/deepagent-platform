---
name: visualization
description: Create safe Mermaid diagrams and structured charts for the chat UI. Use when the user asks for charts, diagrams, flows, comparisons, timelines, or interactive visual explanations.
---

# Visualization

Use this skill when a visual answer would help the user understand structure, flow, comparison, trend, proportion, or change over time.

## Output Options

Prefer fenced Markdown because it stays readable in saved conversation history:

```mermaid
flowchart TD
  A[Start] --> B{Decision}
  B -->|Yes| C[Action]
  B -->|No| D[Fallback]
```

For data charts, use a fenced `chart` JSON block with this schema:

```chart
{
  "type": "line",
  "title": "Monthly Sales",
  "xField": "month",
  "xLabel": "Month",
  "yLabel": "Sales",
  "series": [{"field": "sales", "name": "Sales"}],
  "data": [
    {"month": "Jan", "sales": 120},
    {"month": "Feb", "sales": 150}
  ],
  "source": "Internal sample data"
}
```

Supported chart `type` values are `line`, `area`, `bar`, `pie`, and `scatter`.
Set `"timeline": true` only when the data describes an ordered time series and playback would help.

You may also call `render_ui`:

- `render_ui("chart", {"spec": <chart schema>})`
- `render_ui("mermaid", {"code": "<Mermaid diagram text>"})`

## Rules

1. Never output arbitrary JavaScript, HTML, CSS, or ECharts option objects.
2. Use only the chart schema above; the frontend validates and converts it.
3. Include `source` when using factual or external data.
4. Do not fabricate data. If data is missing, say what is missing and show a template or ask for the data.
5. Use Mermaid for flows, sequence diagrams, architecture, state machines, and relationships.
6. Use charts for numeric comparisons, trends, proportions, and scatter relationships.
7. Keep labels short and readable. Use plain values, not formatted HTML.
8. If the user asks for a visual and text explanation, put the visual first, then explain the key takeaway.
9. Supply 1–2000 data rows and 1–8 series with unique fields. Every row must include `xField` and every series field; use finite numbers or `null` for missing numeric values.
10. Pie charts require exactly one series with nonnegative numeric values. Scatter charts require numeric x values. Include measurement units in axis labels when relevant.
11. Mermaid blocks must not include configuration directives, YAML frontmatter, or `click` interactions. Keep diagrams below 40,000 characters.
