/**
 * Storybook-only stub for @forge/bridge.
 * Mapped via .storybook/main.ts viteFinal alias so that modules with static
 * `import { FeatureFlags, view } from '@forge/bridge'` don't throw a
 * BridgeAPIError during Storybook's module evaluation phase.
 *
 * Only the minimal surface used by production code is exported here.
 * Real bridge calls are never made in Storybook (forgeGlobal.isForge = false).
 */

export class FeatureFlags {
  async initialize(): Promise<void> {}
  async checkFlag(_key: string, defaultValue: boolean): Promise<boolean> {
    return defaultValue
  }
  shutdown(): void {}
}

export const view = {
  getContext: async () => null,
  submit: async (_opts: any) => {},
  close: async () => {},
  onClose: async (_callback: () => Promise<void>) => {},
}

// The real router and Modal methods return Promises and app code chains on them
// (openUrl: `router.open(url).catch(...)`), so the stub resolves instead of
// returning undefined.
export const router = {
  open: async (_url: string) => {},
  navigate: async (_url: string) => {},
}

/**
 * Per-story response overrides. A story sets these before mounting, so a
 * component that reads Confluence users or calls our remote backend can be
 * rendered with realistic data instead of an empty shell. Import this object
 * from '@/stubs/forge-bridge' — Storybook aliases '@forge/bridge' to this same
 * module, so both specifiers resolve to one instance.
 */
export const stubResponses: {
  /** Profiles that POST /wiki/api/v2/users-bulk returns, keyed by accountId. */
  users: Record<string, { displayName: string }>
  /** Response body for any invokeRemote() call, keyed by a substring of its path and, if given, its method. */
  remote: Array<{ match: string; method?: string; status?: number; body: any; delayMs?: number }>
  /**
   * Response for a requestConfluence() call whose URL contains `match`; the
   * first matching entry wins, so list the more specific substrings first.
   * Lets a story drive a component that pages through Confluence REST (the
   * Plan and usage "Where diagrams are used" list) with realistic data.
   */
  confluence: Array<{ match: string; status?: number; body: any; delayMs?: number }>
  /** Every requestConfluence() URL since the last reset, so a story can count requests. */
  seen: string[]
} = { users: {}, remote: [], confluence: [], seen: [] }

export function resetStubResponses(): void {
  stubResponses.users = {}
  stubResponses.remote = []
  stubResponses.confluence = []
  stubResponses.seen = []
}

export const requestConfluence = async (url: string, opts?: any) => {
  stubResponses.seen.push(url)
  const stubbed = stubResponses.confluence.find((r) => url.includes(r.match))
  if (stubbed) {
    if (stubbed.delayMs) await new Promise((resolve) => setTimeout(resolve, stubbed.delayMs))
    return new Response(JSON.stringify(stubbed.body), {
      status: stubbed.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  if (url.includes('/users-bulk')) {
    const { accountIds } = JSON.parse(opts.body) as { accountIds: string[] }
    const results = accountIds.filter(id => stubResponses.users[id]).map(accountId => ({ accountId, ...stubResponses.users[accountId] }))
    return new Response(JSON.stringify({ results }), { status: 200 })
  }
  return new Response('{}', { status: 200 })
}

export const invokeRemote = async (opts: { path: string; method?: string; body?: any }) => {
  const hit = stubResponses.remote.find((r) => opts.path.includes(r.match) && (!r.method || r.method === (opts.method ?? 'GET')))
  if (!hit) return { status: 404, body: 'no stub for ' + opts.path }
  if (hit.delayMs) await new Promise((resolve) => setTimeout(resolve, hit.delayMs))
  return { status: hit.status ?? 200, body: hit.body }
}

export const invoke = async (_name: string, _payload?: any) => ({})

/** Options of every Modal a story's component opened, newest last. A story
 *  calls `onClose` on one to stand in for the modal closing. */
export const openedModals: any[] = []

export class Modal {
  constructor(opts: any) {
    openedModals.push(opts)
  }
  async open() {}
  async close() {}
}
