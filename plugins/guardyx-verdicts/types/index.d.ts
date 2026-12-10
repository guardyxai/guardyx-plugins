export type PendingTokens = string[]

declare module 'claude-code' {
  interface PluginState {
    'guardyx-verdicts': { pending: Shaped<PendingTokens> }
  }
}
