# Chat Visualization Support

The chat UI supports two safe visualization formats:

- Mermaid diagrams in fenced `mermaid` Markdown blocks.
- Data charts in fenced `chart` JSON blocks, or via `render_ui("chart", {"spec": ...})`.

The chart schema is intentionally small so agent output cannot inject arbitrary JavaScript or raw ECharts options:

```json
{
  "type": "line",
  "title": "Example Trend",
  "xField": "month",
  "xLabel": "Month",
  "yLabel": "Value",
  "series": [{"field": "value", "name": "Value"}],
  "data": [{"month": "Jan", "value": 10}],
  "source": "Sample data",
  "timeline": true
}
```

Supported `type` values are `line`, `area`, `bar`, `pie`, and `scatter`.
The frontend validates and converts this schema before rendering.
Charts support up to 2,000 rows and eight series. Numeric values must be finite or `null`; pie charts use one nonnegative numeric series, and scatter charts require numeric x values. Invalid blocks display their source and an error without interrupting the rest of the message.

Mermaid runs in strict mode; configuration directives, frontmatter, and click interactions are rejected.

## Agent Enablement

The default seeded assistant, `开发协作助手`, receives the `visualization` skill automatically during repository setup. Setup is idempotent: existing `skill_ids` are preserved, and the visualization skill is appended only when it is missing.

For custom agents, enable the skill in the admin UI by selecting `visualization` in the agent's skill list, then publish the agent. Runtime agents load only the skills included in their published config.

Existing conversations are pinned to the agent version they started with. If a conversation was created before the visualization skill was published on that agent version, start a new conversation or publish a new agent version and use that version for new chats.

## Protocol

Assistant messages may render visuals through Markdown:

- Use fenced `mermaid` blocks for diagrams.
- Use fenced `chart` JSON blocks for charts.
- Incomplete streaming blocks show a generating placeholder; diagrams and charts render when the assistant message finishes.

Tool results may render visuals through `render_ui`:

```json
{"ui": {"component": "chart", "props": {"spec": {"type": "line", "xField": "month", "series": [{"field": "value"}], "data": [{"month": "Jan", "value": 10}]}}}}
```

```json
{"ui": {"component": "mermaid", "props": {"code": "flowchart LR\nA-->B"}}}
```

History restoration returns completed tool calls with their parsed results, so `render_ui` cards survive page refreshes.

## Browser Smoke

For local verification, run `npm test`, `npm run typecheck`, and `npm run build` from `frontend`, then run `.venv/bin/python -m unittest discover tests` from the repository root. The frontend tests require Node.js with built-in TypeScript stripping (Node 22.18 or newer).

Run the Vite app first:

```bash
cd frontend
npm run dev -- --host 127.0.0.1 --port 5179
```

Then open a Playwright session and run the browser fixture from the repository root. The fixture mocks API responses without using a model or modifying the database.

```bash
mkdir -p output/playwright
"${CODEX_HOME:-$HOME/.codex}/skills/playwright/scripts/playwright_cli.sh" -s=visualization open http://127.0.0.1:5179/static/app/
```

The fixture is stored at `frontend/tests/browser-visualization-smoke.js`; this command reads it with Python and passes the code to the Playwright CLI helper:

```bash
python3 - <<'PY'
import os
import pathlib
import subprocess

repo = pathlib.Path.cwd()
codex_home = pathlib.Path(os.environ.get("CODEX_HOME", pathlib.Path.home() / ".codex"))
script = codex_home / "skills" / "playwright" / "scripts" / "playwright_cli.sh"
code = (repo / "frontend" / "tests" / "browser-visualization-smoke.js").read_text()
subprocess.run([str(script), "-s=visualization", "run-code", code], check=True)
PY
```

The fixture checks Mermaid rendering, all chart types, invalid-block fallback, raw HTML safety, timeline playback, data tables, mobile overflow, and incomplete streaming blocks.
