export type PendingTokens = string[]
export type Decisions = Record<string, 'approved' | 'denied' | 'expired'>

declare module 'claude-code' {
  interface PluginState {
    'guardyx-verdicts': { pending: Shaped<PendingTokens>; decided: Shaped<Decisions> }
  }
}
