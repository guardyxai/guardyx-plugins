import type { Register } from 'claude-code'

export type Verdict = 'allowed' | 'pending' | 'denied'

// Matches guardyx and guardyx-dev style connector names; execute tools only (search/describe carry no verdict).
const GUARDYX_EXEC = /^mcp__guardyx[\w-]*__guardyx_execute(_read)?_tool$/
const DENY_REASONS = /reason=(policy_deny|risk_ceiling|toolbox_frozen|usage_limit_exceeded|access_revoked|rewrite_failed)\b|reviewer denied|"status":\s*"(approval_)?denied"/i
const PENDING = /reason=require_approval\b|"status":\s*"approval_required"/
const TOKEN = /"guardyx_retry_token":\s*"([^"]+)"/

export const isGuardyx = (tool: string) => GUARDYX_EXEC.test(tool)

const asText = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v ?? ''))

// Reads the verdict from the Guardyx MCP result (its status and reason= tail); undefined for failures that are not a policy decision.
export function classify(output: unknown, isError: boolean): Verdict | undefined {
  if (!isError) return 'allowed'
  const text = asText(output)
  if (PENDING.test(text)) return 'pending'
  if (DENY_REASONS.test(text)) return 'denied'
  return undefined
}

const COLOR = { allowed: 'success', pending: 'warning', denied: 'error' } as const
const ORDER: Verdict[] = ['denied', 'pending', 'allowed'] // most urgent first; also picks the line's colour

type Call = { tool: string; isRunning: boolean; isErrored: boolean; isInterrupted: boolean; output?: unknown }

// "guardyx: 1 denied · 2 allowed" for the finished Guardyx calls in a group; undefined when there are none.
export function summarize(calls: readonly Call[]): { text: string; verdict: Verdict } | undefined {
  const counts = new Map<Verdict, number>()
  for (const c of calls) {
    if (!isGuardyx(c.tool) || c.isRunning || c.isInterrupted) continue
    const v = classify(c.output, c.isErrored)
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  const present = ORDER.filter(v => counts.has(v))
  const top = present[0]
  if (!top) return undefined
  return { text: 'guardyx: ' + present.map(v => `${counts.get(v)} ${v}`).join(' · '), verdict: top }
}

export const register: Register = on => {
  // shortcut: lost on reload and never polls Guardyx; a pending entry clears only when Claude retries with its token.
  const pending = new Set<string>()

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (!isGuardyx(e.tool) || ran.deny !== undefined) return ran

    const text = ran.text ?? asText(ran.result)
    const retried = TOKEN.exec(JSON.stringify(e))?.[1]
    if (retried) pending.delete(retried)
    if (classify(text, ran.isError === true) === 'pending') {
      const token = TOKEN.exec(text)?.[1]
      if (token) pending.add(token)
    }
    $.ui.status(pending.size > 0 ? `guardyx · ${pending.size} pending` : undefined)

    return ran
  }).catch(($, e, next) => next(e)) // a bookkeeping failure must never block the call

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const row = await next(e)
    if (!isGuardyx(e.props.tool) || e.props.isRunning || e.props.isInterrupted) return row

    const verdict = classify(e.props.output, e.props.isErrored)
    if (!verdict) return row

    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {row}
        <Text color={COLOR[verdict]}>  guardyx: {verdict}</Text>
      </Box>
    )
  })

  // Tool calls fold into a collapsed group by default, which hides the per-row tags.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    const row = await next(e)
    if (e.props.isExpanded) return row

    const summary = summarize(e.props.calls)
    if (!summary) return row

    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {row}
        <Text color={COLOR[summary.verdict]}>  {summary.text}</Text>
      </Box>
    )
  })
}
