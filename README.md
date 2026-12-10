# Guardyx plugins for Claude Code

Plugins that show what [Guardyx](https://guardyx.ai) decided about your agent's tool calls, right in Claude Code.

## guardyx-verdicts

When Claude calls a tool through the Guardyx MCP server, this plugin shows the policy verdict:

- **On each tool call:** a `guardyx: allowed`, `guardyx: pending` or `guardyx: denied` line under the call (green, amber, red). A pending call also gets a **review** link to its approval.
- **On a collapsed group of calls:** a summary such as `guardyx: 1 denied · 2 allowed`, colored by the most urgent verdict.
- **In the status line:** `guardyx · 1 pending` while approvals are waiting, kept across plugin reloads.

It reads the verdict from the result Guardyx already returns, so it needs no API key. One setting, the Guardyx dashboard URL, sets where the review link opens (default `https://app.guardyx.ai`). It works with any Guardyx MCP connector whose name starts with `guardyx` (for example `guardyx` or `guardyx-dev`).

Limits: a pending tag does not update by itself. It changes when Claude retries the call with its retry token.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install guardyx-verdicts --marketplace guardyxai/guardyx-plugins
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```bash
claude plugin install guardyx-verdicts --marketplace guardyxai/guardyx-plugins
```

In the Claude desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `guardyxai/guardyx-plugins`, then Add plugin.
