import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Decisions, PendingTokens } from '../types'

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
// An entry clears when Claude retries with its token, or when polling sees the approval decided.
export const pending = atom({ plugin: 'guardyx-verdicts', key: 'pending' } as const, [] as PendingTokens, { shape: 'pending-1' })
// Decisions polling saw, by approval id; a pending row reads them to show the outcome.
export const decided = atom({ plugin: 'guardyx-verdicts', key: 'decided' } as const, {} as Decisions, { shape: 'decided-1' })

export type Decision = Decisions[string]
const DECISIONS = new Set<string>(['approved', 'denied', 'expired'])
const DECISION_COLOR = { approved: 'success', denied: 'error', expired: 'warning' } as const
const DECISION_TEXT = { approved: 'approved', denied: 'denied by reviewer', expired: 'expired' } as const
export const POLL_MS = 30_000
const STOP_TEXT = {
  rejected: 'guardyx: the API key was refused, so pending tags will not update. Use a personal gxu_ key.',
  notGuardyx: "guardyx: the dashboard URL did not answer like Guardyx's API, so pending tags will not update. Check the URL.",
} as const

type Fetch = (url: string, init: { headers: Record<string, string>; timeoutMs: number; redirect: 'manual' }) => Promise<{ status: number; ok: boolean; text: string }>
// rejected: Guardyx refused the key; notGuardyx: the dashboard URL answered with a redirect or a page that is not JSON
export type PollResult = { found: Record<string, Decision>; stop?: 'rejected' | 'notGuardyx' }

// One poll: asks Guardyx for each pending approval and returns the ones now decided, or why polling must stop.
export async function poll(fetch: Fetch, dashboard: string, apiKey: string, tokens: readonly string[]): Promise<PollResult> {
  const base = dashboard.replace(/\/+$/, '')
  const found: Record<string, Decision> = {}
  for (const token of tokens) {
    try {
      // manual: a redirect must not carry the key to another host
      const res = await fetch(`${base}/v1/approvals/${encodeURIComponent(token)}`, { headers: { 'X-API-Key': apiKey }, timeoutMs: 10_000, redirect: 'manual' })
      if (res.status === 401 || res.status === 403) return { found, stop: 'rejected' }
      if (res.status >= 300 && res.status < 400) return { found, stop: 'notGuardyx' }
      // Guardyx answers JSON even for an unknown id (404); an HTML page means the URL is not its API.
      let body: { status?: unknown } | null
      try {
        body = JSON.parse(res.text) as { status?: unknown } | null
      } catch {
        return { found, stop: 'notGuardyx' }
      }
      const status = res.ok ? body?.status : undefined
      if (typeof status === 'string' && DECISIONS.has(status)) found[token] = status as Decision
    } catch {
      // a network failure leaves the approval pending; the next poll asks again
    }
  }
  return { found }
}

// The approval page for a retry token (which is the approval id); undefined without an https dashboard URL.
export function reviewUrl(dashboard: unknown, output: unknown): string | undefined {
  const token = TOKEN.exec(asText(output))?.[1]
  if (!token || typeof dashboard !== 'string' || !dashboard.startsWith('https://')) return undefined
  return `${dashboard.replace(/\/+$/, '')}/approvals/${encodeURIComponent(token)}`
}

const statusText = (n: number) => (n > 0 ? `guardyx · ${n} pending` : undefined)

export const register: Register = (on, options) => {
  const { dashboardUrl, apiKey } = options as { dashboardUrl?: unknown; apiKey?: unknown }
  // The key goes only to an https dashboard, and only when the user set one.
  if (typeof apiKey === 'string' && apiKey !== '' && typeof dashboardUrl === 'string' && dashboardUrl.startsWith('https://')) {
    on('session.start', async ($, e, next) => {
      let busy = false
      const timer = $.clock.every(POLL_MS, async () => {
        if (busy) return
        busy = true
        try {
          const tokens = await read($, pending)
          if (tokens.length === 0) return
          const { found, stop } = await poll((url, init) => $.http.fetch(url, init), dashboardUrl, apiKey, tokens)
          if (stop) {
            timer.cancel()
            $.ui.toast(STOP_TEXT[stop])
            return
          }
          if (Object.keys(found).length === 0) return
          await update($, decided, old => ({ ...old, ...found }))
          const list = await update($, pending, old => old.filter(t => !(t in found)))
          $.ui.status(statusText(list.length))
        } finally {
          busy = false
        }
      })
      return next(e)
    })
  }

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
    $.ui.status(statusText(list.length))

    return ran
  }).catch(($, e, next) => next(e)) // a bookkeeping failure must never block the call

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const row = await next(e)
    if (!isGuardyx(e.props.tool) || e.props.isRunning || e.props.isInterrupted) return row

    const verdict = classify(e.props.output, e.props.isErrored)
    if (!verdict) return row

    const { Box, Text, Link } = $.ui.resolve(e)
    const token = verdict === 'pending' ? TOKEN.exec(asText(e.props.output))?.[1] : undefined
    const decision = token ? (await read($, decided))[token] : undefined
    if (decision) {
      return (
        <Box flexDirection="column">
          {row}
          <Text color={DECISION_COLOR[decision]}>  guardyx: {DECISION_TEXT[decision]}</Text>
        </Box>
      )
    }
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
