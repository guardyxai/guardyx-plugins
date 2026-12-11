# guardyx-verdicts

A Claude Code plugin that shows what [Guardyx](https://guardyx.ai) decided about each tool call Claude makes through the Guardyx MCP server.

- **On each tool call:** a `guardyx: allowed`, `guardyx: pending` or `guardyx: denied` line under the call (green, amber, red). A pending call also gets a **review** link to its approval in the Guardyx dashboard.
- **On a collapsed group of calls:** a summary such as `guardyx: 1 denied · 2 allowed`, colored by the most urgent verdict.
- **In the status line:** `guardyx · 1 pending` while approvals are waiting. The count is kept for the session, including across plugin reloads.

It reads the verdict from the result Guardyx already returns, so it needs no API key. Add one only if you want pending tags to update by themselves. It works with any Guardyx MCP connector whose name starts with `guardyx` (for example `guardyx` or `guardyx-dev`).

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Guardyx dashboard URL (`dashboardUrl`) | `https://app.guardyx.ai` | Where the review link opens. Change it for a dev or self-hosted dashboard. It must start with `https://`, or no link is shown. |
| Guardyx API key (`apiKey`) | empty | Turns on polling: every 30 seconds the plugin asks Guardyx about each pending approval, and when one is decided its tag changes to `approved`, `denied by reviewer` or `expired`. Use a personal API key (`gxu_…`) from your Guardyx account; it reads the approvals you can see. An agent's MCP key is refused: if Guardyx refuses the key, the plugin says so once and stops polling. The key is stored as a secret and sent only to the dashboard URL (redirects are not followed). |

## Limits

- Without an API key, a pending tag changes only when Claude retries the call with its retry token.
- An approved call still has to be retried to run: the plugin shows the decision, it does not retry for you.
- Polling runs only while Claude Code is open, and a collapsed group's summary still counts the call as pending.
- Polling uses one dashboard per session. Approvals from another Guardyx connection (say `guardyx` while the URL points at dev) stay pending.
- If the dashboard URL answers with a redirect or a page that is not Guardyx's API, the plugin says so once and stops polling.

## Install

```
/plugin install guardyx-verdicts --marketplace guardyxai/guardyx-plugins
```

See the [repository README](../../README.md) for the other ways to install.
