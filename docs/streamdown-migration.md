# Chat Markdown migration to Streamdown

Implemented on 2026-10-12 in the primary checkout.

## Rendering contract

- Streamdown 2.7.0 replaces direct react-markdown and remark-gfm dependencies.
- MarkdownContent uses streaming mode consistently for live and saved messages. Ending a stream does not switch the rendering tree to static mode.
- Stable custom renderers map chart and mermaid fences to the existing ECharts and strict Mermaid components. A fence's isIncomplete controls its placeholder, independently of the rest of the message.
- Existing chart schema, supported chart types, data tables and playback remain unchanged.
- Renderer identities are stable; message keys no longer contain changing text.
- Existing CSS supplies typography and layout. Semantic strong is retained. Built-in controls and the link confirmation modal are disabled until a UI styling system is chosen; links retain URL sanitization and hardening. Raw HTML is displayed as text rather than interpreted.
- This does not change approval state, tool-card chart lifecycles or expand chart types.

## Verification

From frontend:

```sh
npm run typecheck
npm test
npm run build
```

For deterministic browser regression checks, start Vite in one terminal:

```sh
npm run dev -- --host 127.0.0.1 --port 5178 --strictPort
```

In another terminal:

```sh
npm run test:markdown:browser
```

The runner uses Playwright CLI through npx and closes its own browser session. MARKDOWN_TEST_URL can select a different Vite URL. The test-only harness is not part of the production entry point and does not invoke a model.

Coverage: incomplete chart placeholder; closed chart while response still streams; chart SVG identity across 12 text updates and stream completion; Mermaid SVG identity; partial Chinese emphasis; GFM table; ordinary code and links; text-only mode; invalid chart fallback; unsafe HTML/URL rejection. This is a simulated streaming regression check, not an end-to-end model/backend run.

Typecheck, 5 existing unit tests and browser checks passed. Production build passed with a >500 kB chunk warning. Service health and both / and /admin returned HTTP 200.

## Next step: choose a UI component system

This is a proposed follow-up, not an installed UI dependency or approved redesign.

1. Inventory shared primitives in chat/admin: Button, Input, Textarea, Select, Dialog, Tabs, Toast, Badge, Tooltip, table and form fields. Capture existing chat/admin appearance and important interactions before changing them.
2. Compare Ant Design and shadcn/ui using the same small sample: an agent configuration form and a chat agent-selection dialog. Evaluate form validation, keyboard/focus behavior, Chinese locale, theme fidelity, Streamdown styling compatibility, bundle cost and maintenance work.
3. Decide on one primary system. Ant Design provides ready-made enterprise components; shadcn/ui provides component source that the application owns and customizes. Assess Tailwind/preflight/global CSS scope before adopting shadcn/ui.
4. Establish shared theme tokens and primitives; migrate the sample first, then chat controls, then admin tables/forms. Keep the existing chat/admin themes explicit during the transition.
5. Verify chat send/stop/history, approvals/questions, streaming diagrams, keyboard interaction and admin configuration saves at each stage. Remove superseded CSS only after a migrated component passes checks.

References:

- https://streamdown.ai/docs/custom-renderers
- https://streamdown.ai/docs/configuration
- https://streamdown.ai/docs/styling
- https://ant.design/docs/react/introduce/
- https://ui.shadcn.com/docs

## Follow-up: streamed chart retention and automatic scrolling

The real AG-UI subscriber previously wrote every per-message text buffer into a single response. A later message ID could therefore replace earlier diagrams. The subscriber now retains text segments by message ID, including end events, and marks the response complete only at the run boundary. Existing content is retained when a run resumes.

ChatScrollArea observes both rendered content and viewport size. It follows new text and asynchronously loaded charts while the reader is at the bottom, pauses after upward scrolling, resumes at the bottom, and resets for a new question or conversation. The reset also updates its scroll baseline so a queued old scroll event cannot cancel a new run's follow state.

Additional checks:

```sh
# With the Vite fixture server above running:
npm run test:chat:browser
```

The browser test uses the actual HttpAgent and Chat UI with simulated SSE: 5 data charts + 6 diagrams survive stream completion; multiple text message IDs retain their charts; scrolling follows growing content, pauses/resumes for manual scrolling, resets on a new question, and retains charts on history replay. Unit tests cover cumulative buffers, late end events and resumed content. No real model request is sent by these tests.
