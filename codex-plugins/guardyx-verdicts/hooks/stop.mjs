// Codex Stop hook: at the end of each turn, report this turn's Guardyx calls that are pending approval or denied.
// Codex 0.169 fires PostToolUse only for successful MCP calls, and a Guardyx pending/denied result is an
// error (isError: true), so the verdicts are read from the session transcript instead.
// It never blocks: any failure exits 0 with no output.
import { closeSync, fstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Same rules as the Claude Code plugin (plugins/guardyx-verdicts/hooks/register.tsx); keep them in step.
const SERVER = /^guardyx[\w-]*$/
const TOOL = /^guardyx_execute(_read)?_tool$/
const DENY_REASONS = /reason=(policy_deny|risk_ceiling|toolbox_frozen|usage_limit_exceeded|access_revoked|rewrite_failed)\b|reviewer denied|"status":\s*"(approval_)?denied"/i
const PENDING = /reason=require_approval\b|"status":\s*"approval_required"/
const TOKEN = /"guardyx_retry_token":\s*"([^"]+)"/

// The result's plain text plus its structuredContent, so the patterns see unescaped quotes.
const textOf = result =>
  [...(Array.isArray(result?.content) ? result.content : []).map(c => c?.text ?? ''), JSON.stringify(result?.structuredContent ?? {})].join('\n')

// structuredContent.status is Guardyx's own verdict; the text can also hold upstream error text, so it is only a fallback.
const STATUS = new Map([['approval_required', 'pending'], ['denied', 'denied'], ['approval_denied', 'denied']])

export function classify(result) {
  if (result?.isError !== true) return undefined // allowed calls stay silent
  const status = result.structuredContent?.status
  if (typeof status === 'string') return STATUS.get(status)
  const text = textOf(result)
  if (PENDING.test(text)) return 'pending'
  if (DENY_REASONS.test(text)) return 'denied'
  return undefined
}

// The finished Guardyx calls of one turn, read from the transcript's item_completed McpToolCall events.
export function guardyxCalls(transcript, turnId) {
  const calls = []
  for (const line of transcript.split('\n')) {
    if (!line.includes('"McpToolCall"') || !line.includes(turnId)) continue
    let item
    try { item = JSON.parse(line).payload } catch { continue }
    if (item?.type !== 'item_completed' || item.turn_id !== turnId) continue
    const call = item.item
    if (call?.type === 'McpToolCall' && SERVER.test(call.server ?? '') && TOOL.test(call.tool ?? '')) calls.push(call)
  }
  return calls
}

// Calls are in transcript order. Pending is counted per approval: a retry with a token clears it, as in the Claude plugin.
export function message(calls, dashboard) {
  const base = typeof dashboard === 'string' && dashboard.startsWith('https://') ? dashboard.replace(/\/+$/, '') : undefined
  const tokens = new Set() // retry tokens of calls still waiting; the token is the approval id
  let tokenless = 0
  let denied = 0
  for (const call of calls) {
    const args = typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {})
    const retried = TOKEN.exec(args)?.[1]
    if (retried) tokens.delete(retried)
    const verdict = classify(call.result)
    if (verdict === 'denied') denied++
    if (verdict !== 'pending') continue
    const given = call.result.structuredContent?.retry_token
    const token = typeof given === 'string' ? given : TOKEN.exec(textOf(call.result))?.[1]
    if (token) tokens.add(token)
    else tokenless++
  }
  const pending = tokens.size + tokenless
  if (denied + pending === 0) return undefined
  const parts = [denied && `${denied} denied`, pending && `${pending} pending approval`].filter(Boolean)
  const links = base ? [...tokens].map(t => `  review: ${base}/approvals/${encodeURIComponent(t)}`) : []
  return ['guardyx: ' + parts.join(' · '), ...links].join('\n')
}

// shortcut: reads only the transcript's last 16 MB, so a turn bigger than that can miss its earliest calls; stream the whole file if that matters.
const TAIL_BYTES = 16 * 1024 * 1024
export function readTail(path, max = TAIL_BYTES) {
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    const length = Math.min(size, max)
    const buf = Buffer.alloc(length)
    readSync(fd, buf, 0, length, size - length)
    return buf.toString('utf8') // a cut first line fails to parse and is skipped
  } finally {
    closeSync(fd)
  }
}

function main() {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'))
    if (!input.transcript_path || !input.turn_id) return
    const calls = guardyxCalls(readTail(input.transcript_path), input.turn_id)
    const text = message(calls, process.env.GUARDYX_DASHBOARD_URL || 'https://app.guardyx.ai')
    if (text) process.stdout.write(JSON.stringify({ systemMessage: text }))
  } catch {
    // never block the turn
  }
}

// Run as a script, also through a symlinked path (Codex's plugin cache can be one).
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main()
