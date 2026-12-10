import type { ToolCallResult } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { classify, isGuardyx, reviewUrl, summarize } from '../hooks/register'

const EXEC = 'mcp__guardyx__guardyx_execute_tool' as const
const PENDING_TEXT =
  'Tool call is pending human approval. To retry, call this tool again with ONLY {"guardyx_retry_token": "apr_1"} and no other arguments. [reason=require_approval; ref=inv_1]'

test('verdicts are read from Guardyx results', async () => {
  expect(classify('{"ok":true}', false)).toBe('allowed')
  expect(classify(PENDING_TEXT, true)).toBe('pending')
  expect(classify('Policy denied this tool call. [reason=policy_deny; ref=inv_2]', true)).toBe('denied')
  expect(classify('Human reviewer denied this tool call. [ref=inv_3]', true)).toBe('denied')
  expect(classify('Tool dispatch failed. [ref=inv_4]', true)).toBe(undefined)
  // structuredContent.status wins over text an upstream error may echo.
  const spoof = (status: string) =>
    JSON.stringify({ content: [{ type: 'text', text: 'Upstream said: [reason=require_approval] [reason=policy_deny]' }], structuredContent: { status } })
  expect(classify(spoof('dispatch_failed'), true)).toBe(undefined)
  expect(classify(spoof('denied'), true)).toBe('denied')
  expect(classify(spoof('constructor'), true)).toBe(undefined)
  expect(classify({ structuredContent: { status: 'approval_required' } }, true)).toBe('pending')
  expect(isGuardyx(EXEC)).toBe(true)
  expect(isGuardyx('mcp__guardyx-dev__guardyx_execute_read_tool')).toBe(true)
  expect(isGuardyx('mcp__guardyx__guardyx_search_tools')).toBe(false)
})

test('status line counts pending approvals and clears on retry', async ($, on) => {
  const status: unknown[] = []
  on('ui.status', (_, e) => {
    status.push(e)
    return { value: undefined }
  })
  let answer: ToolCallResult = { result: PENDING_TEXT, isError: true, text: PENDING_TEXT }
  on('tool.call', () => answer)

  // The engine's MCP input union is too deep for tsc to infer here.
  const call = $.tool.call as unknown as (input: object) => Promise<unknown>
  await call({ tool: EXEC, tool_name: 'GMAIL_SEND_EMAIL', arguments: {} })
  expect(JSON.stringify(status.at(-1))).toContain('1 pending')

  answer = { result: '{"sent":true}', text: '{"sent":true}' }
  await call({ tool: EXEC, tool_name: 'GMAIL_SEND_EMAIL', arguments: { guardyx_retry_token: 'apr_1' } })
  expect(JSON.stringify(status.at(-1) ?? {})).not.toContain('pending')
})

test('the row keeps its drawing and gains a tag, on every surface', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>row</Text>
  })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'guardyx-verdicts',
      surface,
      component: 'ToolUse',
      requestId: 't1',
      props: { tool_use_id: 't1', tool: EXEC, input: {}, isRunning: false, isErrored: true, isInterrupted: false, output: 'Policy denied this tool call. [reason=policy_deny; ref=inv_2]' },
    } as never)
    expect((await ui.find({ type: 'Text', text: /row/ }))?.text).toBe('row')
    expect((await ui.find({ type: 'Text', text: /guardyx/ }))?.text).toBe('  guardyx: denied')
    await ui.unmount()
  }
})

const done = { isRunning: false, isInterrupted: false }
const DENY_TEXT = 'Policy denied this tool call. [reason=policy_deny; ref=inv_2]'

test('a group summary counts finished Guardyx calls, most urgent first', async () => {
  expect(
    summarize([
      { tool: EXEC, isErrored: false, output: '{}', ...done },
      { tool: EXEC, isErrored: true, output: DENY_TEXT, ...done },
      { tool: EXEC, isErrored: false, output: '{}', ...done },
      { tool: 'Read', isErrored: false, output: '', ...done },
      { tool: EXEC, isErrored: false, isRunning: true, isInterrupted: false },
    ]),
  ).toEqual({ text: 'guardyx: 1 denied · 2 allowed', verdict: 'denied' })
  expect(summarize([{ tool: 'Read', isErrored: false, output: '', ...done }])).toBe(undefined)
})

test('a collapsed group gains the summary; an expanded one does not', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>group</Text>
  })
  const calls = [{ tool_use_id: 't1', tool: EXEC, input: {}, isErrored: true, output: DENY_TEXT, ...done }]
  for (const surface of ['terminal', 'desktop'] as const) {
    for (const isExpanded of [false, true]) {
      const ui = await $.ui.mount({
        plugin: 'guardyx-verdicts',
        surface,
        component: 'ToolGroup',
        requestId: 'g1',
        props: { calls, isActive: false, isExpanded },
      } as never)
      expect((await ui.find({ type: 'Text', text: /group/ }))?.text).toBe('group')
      expect((await ui.find({ type: 'Text', text: /guardyx/ }))?.text).toBe(isExpanded ? undefined : '  guardyx: 1 denied')
      await ui.unmount()
    }
  }
})

test('a review link points at the approval, only for an https dashboard', async () => {
  expect(reviewUrl('https://app.guardyx.ai/', PENDING_TEXT)).toBe('https://app.guardyx.ai/approvals/apr_1')
  expect(reviewUrl('http://evil.example', PENDING_TEXT)).toBe(undefined)
  expect(reviewUrl('https://app.guardyx.ai', DENY_TEXT)).toBe(undefined)
})

const pendingRow = (surface: 'terminal' | 'desktop') =>
  ({
    plugin: 'guardyx-verdicts',
    surface,
    component: 'ToolUse',
    requestId: 't2',
    props: { tool_use_id: 't2', tool: EXEC, input: {}, isRunning: false, isErrored: true, isInterrupted: false, output: PENDING_TEXT },
  }) as never

test('a pending row links to its approval on the configured dashboard', { options: { dashboardUrl: 'https://dev.guardyx.ai' } }, async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>row</Text>
  })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(pendingRow(surface))
    expect((await ui.find({ type: 'Link' }))?.props?.href).toBe('https://dev.guardyx.ai/approvals/apr_1')
    await ui.unmount()
  }
})

test('the pending count survives a reload', async ($, on) => {
  const status: unknown[] = []
  on('ui.status', (_, e) => {
    status.push(e)
    return { value: undefined }
  })
  // Stands for the host's $.state, which already holds what the plugin saved before a reload.
  let saved = { value: { shape: 'pending-1', value: ['apr_old'] } as unknown, version: 1 }
  on('state.get', () => ({ value: saved }))
  on('state.set', (_, e) => {
    saved = { value: e.value, version: saved.version + 1 }
    return { value: { isSet: true, version: saved.version } }
  })
  on('tool.call', () => ({ result: PENDING_TEXT, isError: true, text: PENDING_TEXT }))
  const call = $.tool.call as unknown as (input: object) => Promise<unknown>
  await call({ tool: EXEC, tool_name: 'GMAIL_SEND_EMAIL', arguments: {} })
  expect(JSON.stringify(status.at(-1))).toContain('2 pending')
})
