import { atom, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { PendingTokens } from '../types'

export type Verdict = 'allowed' | 'pending' | 'denied'

// Matches guardyx and guardyx-dev style connector names; execute tools only (search/describe carry no verdict).
const GUARDYX_EXEC = /^mcp__guardyx[\w-]*__guardyx_execute(_read)?_tool$/
const DENY_REASONS = /reason=(policy_deny|risk_ceiling|toolbox_frozen|usage_limit_exceeded|access_revoked|rewrite_failed)\b|reviewer denied|"status":\s*"(approval_)?denied"/i
const PENDING = /reason=require_approval\b|"status":\s*"approval_required"/
const TOKEN = /"guardyx_retry_token":\s*"([^"]+)"/

export const isGuardyx = (tool: string) => GUARDYX_EXEC.test(tool)

const asText = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v ?? ''))

// structuredContent.status is Guardyx's own verdict; the text can also hold upstream error text, so it is only a fallback.
const STATUS = new Map<string, Verdict>([['approval_required', 'pending'], ['denied', 'denied'], ['approval_denied', 'denied']])

function statusOf(output: unknown): string | undefined {
  let value = output
  if (typeof output === 'string' && output.startsWith('{')) {
    try { value = JSON.parse(output) } catch { return undefined }
  }
  const status = (value as { structuredContent?: { status?: unknown } } | null)?.structuredContent?.status
  return typeof status === 'string' ? status : undefined
}

// Reads the verdict from the Guardyx MCP result (its status, else its reason= tail); undefined for failures that are not a policy decision.
export function classify(output: unknown, isError: boolean): Verdict | undefined {
  if (!isError) return 'allowed'
  const status = statusOf(output)
  if (status !== undefined) return STATUS.get(status)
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

// Retry tokens (approval ids) of pending calls; $.state keeps them across reloads for the session.
// shortcut: never polls Guardyx; an entry clears only when Claude retries with its token (guardyx#139).
export const pending = atom({ plugin: 'guardyx-verdicts', key: 'pending' } as const, [] as PendingTokens, { shape: 'pending-1' })

// The approval page for a retry token (which is the approval id); undefined without an https dashboard URL.
export function reviewUrl(dashboard: unknown, output: unknown): string | undefined {
  const token = TOKEN.exec(asText(output))?.[1]
  if (!token || typeof dashboard !== 'string' || !dashboard.startsWith('https://')) return undefined
  return `${dashboard.replace(/\/+$/, '')}/approvals/${encodeURIComponent(token)}`
}

export const register: Register = (on, options) => {
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (!isGuardyx(e.tool) || ran.deny !== undefined) return ran

    const text = ran.text ?? asText(ran.result)
    const retried = TOKEN.exec(JSON.stringify(e))?.[1]
    const token = classify(text, ran.isError === true) === 'pending' ? TOKEN.exec(text)?.[1] : undefined
    const list = await update($, pending, old => {
      const kept = old.filter(t => t !== retried)
      return token && !kept.includes(token) ? [...kept, token] : kept
    })
    $.ui.status(list.length > 0 ? `guardyx · ${list.length} pending` : undefined)

    return ran
  }).catch(($, e, next) => next(e)) // a bookkeeping failure must never block the call

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const row = await next(e)
    if (!isGuardyx(e.props.tool) || e.props.isRunning || e.props.isInterrupted) return row

    const verdict = classify(e.props.output, e.props.isErrored)
    if (!verdict) return row

    const { Box, Text, Link } = $.ui.resolve(e)
    const href = verdict === 'pending' ? reviewUrl(options.dashboardUrl, e.props.output) : undefined

    return (
      <Box flexDirection="column">
        {row}
        <Box>
          <Text color={COLOR[verdict]}>  guardyx: {verdict}</Text>
          {href && <Text color={COLOR[verdict]}> · </Text>}
          {href && <Link href={href} label="review" />}
        </Box>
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
