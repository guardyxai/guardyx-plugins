# guardyx-verdicts

A Claude Code plugin that shows what [Guardyx](https://guardyx.ai) decided about each tool call Claude makes through the Guardyx MCP server.

- **On each tool call:** a `guardyx: allowed`, `guardyx: pending` or `guardyx: denied` line under the call (green, amber, red). A pending call also gets a **review** link to its approval in the Guardyx dashboard.
- **On a collapsed group of calls:** a summary such as `guardyx: 1 denied · 2 allowed`, colored by the most urgent verdict.
- **In the status line:** `guardyx · 1 pending` while approvals are waiting. The count is kept for the session, including across plugin reloads.

It reads the verdict from the result Guardyx already returns, so it needs no API key. It works with any Guardyx MCP connector whose name starts with `guardyx` (for example `guardyx` or `guardyx-dev`).

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Guardyx dashboard URL (`dashboardUrl`) | `https://app.guardyx.ai` | Where the review link opens. Change it for a dev or self-hosted dashboard. It must start with `https://`, or no link is shown. |

## Limits

A pending tag does not update by itself: it changes when Claude retries the call with its retry token.

## Install

```
/plugin install guardyx-verdicts --marketplace guardyxai/guardyx-plugins
```

See the [repository README](../../README.md) for the other ways to install.
