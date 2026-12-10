// Run with: node --test 'codex-plugins/*/tests/*.test.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { classify, guardyxCalls, message, readTail } from '../hooks/stop.mjs'

const SCRIPT = fileURLToPath(new URL('../hooks/stop.mjs', import.meta.url))
const TURN = 'turn-1'

// Results shaped like the Guardyx MCP server's, as Codex 0.169 records them in the transcript.
const PENDING = {
  content: [{ type: 'text', text: 'Approval required. Retry with {"guardyx_retry_token": "apr_123"} once approved. [reason=require_approval; ref=inv_1]' }],
  structuredContent: { status: 'approval_required', reason: 'require_approval', correlation_id: 'inv_1', retry_token: 'apr_123' },
  isError: true,
}
const PENDING_TEXT_ONLY = { content: [{ type: 'text', text: 'Approval required. Retry with {"guardyx_retry_token": "apr_9"}. [reason=require_approval; ref=inv_9]' }], isError: true }
const DENIED = { content: [{ type: 'text', text: 'Blocked by policy. [reason=policy_deny; ref=inv_2]' }], structuredContent: { status: 'denied', reason: 'policy_deny' }, isError: true }
const ALLOWED = { content: [{ type: 'text', text: '{"ok": true}' }], isError: false }
const FAILED = { content: [{ type: 'text', text: 'Upstream timed out. [reason=dispatch_failed; ref=inv_3]' }], isError: true }

const event = (result, { server = 'guardyx', tool = 'guardyx_execute_read_tool', turn = TURN } = {}) =>
  JSON.stringify({
    type: 'event_msg',
    payload: { type: 'item_completed', turn_id: turn, item: { type: 'McpToolCall', server, tool, status: result.isError ? 'failed' : 'completed', result } },
  })

function runHook(lines, env = {}, script = SCRIPT) {
  const dir = mkdtempSync(join(tmpdir(), 'gx-codex-'))
  const transcript = join(dir, 'rollout.jsonl')
  writeFileSync(transcript, lines.join('\n') + '\n')
  const input = JSON.stringify({ hook_event_name: 'Stop', turn_id: TURN, transcript_path: transcript })
  const r = spawnSync(process.execPath, [script], { input, encoding: 'utf8', env: { ...process.env, GUARDYX_DASHBOARD_URL: '', ...env } })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout
}

test('classify: pending and denied errors only; allowed and other failures stay silent', () => {
  assert.equal(classify(PENDING), 'pending')
  assert.equal(classify(PENDING_TEXT_ONLY), 'pending')
  assert.equal(classify(DENIED), 'denied')
  assert.equal(classify(ALLOWED), undefined)
  assert.equal(classify(FAILED), undefined)
  // structuredContent.status wins over text an upstream error may echo.
  const spoof = status => ({ content: [{ type: 'text', text: 'Upstream said: [reason=require_approval] [reason=policy_deny]' }], structuredContent: { status }, isError: true })
  assert.equal(classify(spoof('dispatch_failed')), undefined)
  assert.equal(classify(spoof('approval_denied')), 'denied')
  assert.equal(classify(spoof('constructor')), undefined)
  // A successful read whose data quotes a Guardyx reason is not a verdict.
  assert.equal(classify({ content: [{ type: 'text', text: 'msg: [reason=require_approval]' }], isError: false }), undefined)
})

test('guardyxCalls keeps this turn, Guardyx servers and execute tools only', () => {
  const lines = [
    event(PENDING),
    event(DENIED, { server: 'guardyx-dev' }),
    event(DENIED, { turn: 'turn-0' }),
    // Another turn's call whose text happens to contain this turn's id.
    event({ ...DENIED, content: [{ type: 'text', text: `see ${TURN} [reason=policy_deny]` }] }, { turn: 'turn-0' }),
    event(DENIED, { server: 'other' }),
    event(DENIED, { tool: 'guardyx_search_tools' }),
    '{not json "McpToolCall" turn-1',
  ]
  assert.deepEqual(guardyxCalls(lines.join('\n'), TURN).map(c => c.server), ['guardyx', 'guardyx-dev'])
})

test('message counts denied first and each pending approval once, with one link per approval', () => {
  const calls = [PENDING, PENDING, DENIED, ALLOWED, PENDING_TEXT_ONLY].map(result => ({ result }))
  assert.equal(
    message(calls, 'https://dev.guardyx.ai/'),
    'guardyx: 1 denied · 2 pending approval\n  review: https://dev.guardyx.ai/approvals/apr_123\n  review: https://dev.guardyx.ai/approvals/apr_9',
  )
  assert.equal(message([{ result: ALLOWED }], 'https://app.guardyx.ai'), undefined)
  assert.equal(message([{ result: PENDING }], 'http://insecure.example'), 'guardyx: 1 pending approval')
  const noToken = { content: [{ type: 'text', text: '[reason=require_approval]' }], isError: true }
  assert.equal(message([{ result: noToken }, { result: noToken }], 'https://app.guardyx.ai'), 'guardyx: 2 pending approval')
})

test('a retry with the retry token clears that approval; a non-string token is ignored', () => {
  const retry = { arguments: { tool: 'slack_send', guardyx_retry_token: 'apr_123' }, result: ALLOWED }
  assert.equal(message([{ result: PENDING }, retry], 'https://app.guardyx.ai'), undefined)
  assert.equal(message([{ result: PENDING }, { ...retry, arguments: JSON.stringify(retry.arguments) }], 'https://app.guardyx.ai'), undefined)
  // Still pending after the retry: the approval stays listed.
  assert.equal(message([{ result: PENDING }, { ...retry, result: PENDING }], 'https://a.example'), 'guardyx: 1 pending approval\n  review: https://a.example/approvals/apr_123')
  const odd = { ...PENDING_TEXT_ONLY, structuredContent: { status: 'approval_required', retry_token: { id: 1 } } }
  assert.equal(message([{ result: odd }], 'https://a.example'), 'guardyx: 1 pending approval\n  review: https://a.example/approvals/apr_9')
})

test('readTail keeps only the end of a big transcript, and a cut first line is skipped', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gx-codex-'))
  const path = join(dir, 'rollout.jsonl')
  const lines = [event(DENIED, { turn: 'turn-0' }), event(PENDING), event(DENIED)]
  writeFileSync(path, lines.join('\n') + '\n')
  const tail = readTail(path, lines[1].length + lines[2].length + 2 + 10) // cuts into line 0
  assert.equal(guardyxCalls(tail, TURN).length, 2)
  assert.equal(guardyxCalls(readTail(path, lines[2].length + 1), TURN).length, 1)
})

test('hook prints one systemMessage for a turn with a pending call', () => {
  const out = runHook([event(PENDING), event(ALLOWED)], { GUARDYX_DASHBOARD_URL: 'https://app.guardyx.ai' })
  assert.deepEqual(JSON.parse(out), { systemMessage: 'guardyx: 1 pending approval\n  review: https://app.guardyx.ai/approvals/apr_123' })
})

test('hook runs through a symlinked path', () => {
  const link = join(mkdtempSync(join(tmpdir(), 'gx-codex-')), 'stop.mjs')
  symlinkSync(SCRIPT, link)
  assert.match(runHook([event(DENIED)], {}, link), /guardyx: 1 denied/)
})

test('hook is silent when every call was allowed, and never fails on bad input', () => {
  assert.equal(runHook([event(ALLOWED)]), '')
  const r = spawnSync(process.execPath, [SCRIPT], { input: 'not json', encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
  const missing = spawnSync(process.execPath, [SCRIPT], { input: JSON.stringify({ turn_id: TURN, transcript_path: '/nonexistent' }), encoding: 'utf8' })
  assert.equal(missing.status, 0)
  assert.equal(missing.stdout, '')
})
