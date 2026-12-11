# Guardyx plugins for Claude Code and Codex

Plugins that show what [Guardyx](https://guardyx.ai) decided about your agent's tool calls, right in Claude Code or the Codex CLI.

## guardyx-verdicts (Claude Code)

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

Or ask Claude to do it. In a Claude Code session (terminal or the desktop app's Code tab), send:

```
Install the guardyx-verdicts plugin from the guardyxai/guardyx-plugins marketplace and set its dashboard URL to https://app.guardyx.ai
```

Claude runs the install and configure commands for you; approve them when asked. If its tags do not show up, start a new session. This does not work in a plain claude.ai chat, which has no shell.

## guardyx-verdicts (Codex CLI)

The Codex version lives in [`codex-plugins/guardyx-verdicts`](codex-plugins/guardyx-verdicts). Codex has no status line or row tags, so at the end of each turn it prints one warning when Guardyx calls in that turn were held or blocked:

```
guardyx: 1 denied · 1 pending approval
  review: https://app.guardyx.ai/approvals/apr_123
```

Turns where every Guardyx call was allowed print nothing. Install:

```bash
codex plugin marketplace add guardyxai/guardyx-plugins
```

```bash
codex plugin add guardyx-verdicts@guardyx-plugins
```

Or ask Codex to do it. In a Codex session, send:

```
Install the guardyx-verdicts plugin from the guardyxai/guardyx-plugins marketplace
```

Codex may ask to run the commands outside its sandbox, because they download the plugin and write to `~/.codex`. Approve them when asked.

Codex does not run a plugin's hooks until you trust them: run `/hooks` in a Codex session and trust the guardyx-verdicts hook. Codex cannot do this step for you. It needs `node` on your `PATH`. See its [README](codex-plugins/guardyx-verdicts/README.md) for settings and limits.
