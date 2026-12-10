# guardyx-verdicts for Codex

At the end of each Codex turn, lists the Guardyx tool calls in that turn that are waiting for approval or were denied, with a review link for each pending one. Turns where every Guardyx call was allowed print nothing.

```
guardyx: 1 denied · 1 pending approval
  review: https://app.guardyx.ai/approvals/apr_123
```

It reads the verdict from the result the Guardyx MCP server already returns, so it needs no API key. It works with any Guardyx MCP server whose name in your Codex config starts with `guardyx` (for example `guardyx` or `guardyx-dev`).

## Settings

| Environment variable | Default | What it does |
|---|---|---|
| `GUARDYX_DASHBOARD_URL` | `https://app.guardyx.ai` | Where review links open. Set it for a dev or self-hosted dashboard; it must start with `https://`, or the links are left out. |

## Limits

- It reports once per turn, not under each call: Codex 0.169 runs `PostToolUse` hooks only for calls that succeed, and Guardyx returns pending and denied calls as errors. The hook reads them from the session transcript when the turn ends.
- It does not track approvals after the turn, and it never approves or blocks anything. A pending approval drops off the list when the agent retries with its retry token in the same turn.
- It reads the last 16 MB of the session transcript, so a single turn bigger than that can miss its earliest calls.
- Guardyx used through a ChatGPT app connector (`codex_apps`) is not covered.
- Needs `node` on your `PATH`, and you must trust the hook with `/hooks` after installing or updating.

## Tests

```bash
node --test 'codex-plugins/*/tests/*.test.mjs'
```
