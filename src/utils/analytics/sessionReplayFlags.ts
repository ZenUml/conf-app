/**
 * Mixpanel session-replay targeted inspection, controlled live from the Forge
 * Developer Console.
 *
 * The typed analytics path has separate forced and authoring replay sources
 * (see trackAnalyticsEvent.ts). This module only answers one question: is this
 * install in the `session-replay-full` targeting rule? Add a customer's install
 * to that rule to capture 100% of their sessions; remove it when done. There
 * is no general sampling flag: outside targeting, the baseline is 0%.
 *
 * Uses the @forge/bridge client-side FeatureFlags SDK (bridge >= 5.15):
 * `initialize()` downloads the flag configuration once through the Forge
 * bridge, then `checkFlag()` evaluates locally. No Forge Function is invoked
 * and our Cloudflare backend is not in the path.
 *
 * Fail-closed: any init/context error, the standalone (non-Forge) dev
 * environment, and a flag that does not exist all evaluate to 0% (`checkFlag`
 * default false). One read per iframe load, shared with the flags below, so
 * Console changes apply on the next iframe mount.
 */

import { getContext } from '@/model/globals/forgeGlobal';

export const FULL_FLAG = 'session-replay-full';

// 'timeout' is never returned by getSessionReplayConfig: trackAnalyticsEvent
// substitutes it when the bounded flag wait is cut short (#707).
export type SessionReplaySource = 'targeted' | 'off' | 'timeout';

export interface SessionReplayConfig {
  /** `record_sessions_percent` to pass to `mixpanel.init`. */
  percent: number;
  /** Why we landed on `percent` — registered as a Mixpanel super-property. */
  source: SessionReplaySource;
}

type FeatureFlagEnvironment = 'development' | 'staging' | 'production';

// Forge context reports DEVELOPMENT/STAGING/PRODUCTION; the SDK wants
// lowercase. Unknown/missing maps to 'production', where flags are off until
// explicitly configured — the fail-closed direction.
export function mapEnvironment(environmentType: unknown): FeatureFlagEnvironment {
  const env = typeof environmentType === 'string' ? environmentType.toLowerCase() : '';
  return env === 'development' || env === 'staging' ? env : 'production';
}

interface FlagClient {
  initialize(
    user: {
      attributes?: Record<string, string | number>;
      identifiers?: { installContext?: string; accountId?: string };
    },
    config?: { environment: FeatureFlagEnvironment },
  ): Promise<void>;
  checkFlag(flagName: string, defaultValue?: boolean): boolean;
  shutdown(): void;
}

async function defaultCreateClient(): Promise<FlagClient> {
  const { FeatureFlags } = await import('@forge/bridge');
  return new FeatureFlags();
}

const OFF: SessionReplayConfig = { percent: 0, source: 'off' };

/**
 * Flags answered by the same flag-configuration download as session replay, so
 * an iframe makes at most one read (#1575, Division decision 2026-12-10: one
 * combined read). Whichever asks first (the session-replay initialize on the
 * first kept analytics event, or a flag reader) starts the read; the other
 * waits for the same one.
 */
const PIGGYBACK_FLAGS = ['diagram-comments-enabled'] as const;
type PiggybackFlag = (typeof PIGGYBACK_FLAGS)[number];
type Answers = Partial<Record<PiggybackFlag, boolean>>;

/**
 * The answers are also kept for the UTC day, per site, in the app origin's
 * localStorage. A repeat view of a macro uses the answer an earlier view saved
 * today and makes no read at all. A new UTC day ignores the saved answer, so
 * the first view of the day reads the flag again: turning the flag on or off
 * reaches readers by the next UTC day at the latest (Division decision
 * 2026-12-10). Only a successful evaluation is saved.
 *
 * Defect F (PR #1575): a view without a saved answer used to wait for its own
 * session-replay initialize, which a repeat view (macro_viewed repeats are
 * sampled at 1%) usually never runs, so comments stayed off until the next
 * UTC day. Such a view now reads the flag itself; the read never depends on
 * an analytics event.
 */
const FLAGS_OF_DAY_PREFIX = 'zenuml.flagsOfDay';
type DayStorage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
interface DayDeps {
  storage?: DayStorage | null;
  clock?: () => number;
}

function defaultDayStorage(): DayStorage | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function parseDayRecord(raw: string | null | undefined, deps?: DayDeps): Answers | null {
  try {
    if (!raw) return null;
    const record = JSON.parse(raw) as { d?: string; f?: Answers };
    return record?.d === utcDay((deps?.clock ?? Date.now)()) && record.f ? record.f : null;
  } catch {
    return null;
  }
}

function readDayAnswers(cloudId: string, deps?: DayDeps): Answers | null {
  try {
    const storage = deps?.storage === undefined ? defaultDayStorage() : deps.storage;
    return parseDayRecord(storage?.getItem(`${FLAGS_OF_DAY_PREFIX}:${cloudId}`), deps);
  } catch {
    return null;
  }
}

/**
 * Round 7 (PR #1575): an aborted flag request or an empty 200 body does not
 * make `initialize` reject; the configuration is just empty and `checkFlag`
 * returns whatever default it is given. A flag counts as answered only when
 * the configuration holds it: asked with both defaults, it gives one value.
 */
function evaluatedFlag(client: FlagClient, name: string): boolean | undefined {
  const asFalse = client.checkFlag(name, false);
  return asFalse === client.checkFlag(name, true) ? asFalse : undefined;
}

/**
 * Resolves with today's answer for `name` once another iframe of this site
 * saves one (the `storage` event reaches every other same-origin document).
 * Never resolves otherwise: the caller stays off. No retry.
 */
function nextSavedAnswer(cloudId: string, name: PiggybackFlag, deps?: DayDeps): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return;
    const key = `${FLAGS_OF_DAY_PREFIX}:${cloudId}`;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key) return;
      const saved = parseDayRecord(event.newValue, deps);
      if (!saved || !(name in saved)) return;
      window.removeEventListener('storage', onStorage);
      resolve(saved[name] === true);
    };
    window.addEventListener('storage', onStorage);
  });
}

function saveDayAnswers(cloudId: string, flags: Answers, deps?: DayDeps): void {
  try {
    const storage = deps?.storage === undefined ? defaultDayStorage() : deps.storage;
    storage?.setItem(`${FLAGS_OF_DAY_PREFIX}:${cloudId}`, JSON.stringify({ d: utcDay((deps?.clock ?? Date.now)()), f: flags }));
  } catch {
    // Storage unavailable: this iframe still has its own answer.
  }
}

type ReadDeps = DayDeps & {
  createClient?: () => Promise<FlagClient>;
  getForgeContext?: () => Promise<{ cloudId?: string; accountId?: string; environmentType?: string } | undefined>;
};

interface FlagRead {
  /** Session replay is targeted at this install. */
  full: boolean;
  answers: Answers;
}

/** This iframe's one flag-configuration read, shared by every caller. */
let flagRead: Promise<FlagRead> | null = null;

function readFlagsOnce(deps?: ReadDeps): Promise<FlagRead> {
  flagRead ??= evaluateFlags(deps);
  return flagRead;
}

async function evaluateFlags(deps?: ReadDeps): Promise<FlagRead> {
  let client: FlagClient | undefined;
  try {
    const context = await (deps?.getForgeContext ?? getContext)();
    const cloudId = context?.cloudId;
    // Fail-closed: without a cloudId there is no install to target
    // (standalone dev, or an unexpected context shape). The Custom UI context
    // has NO `installContext` field — the install ARI is constructed from
    // cloudId and passed as an ATTRIBUTE, with accountId as the bucketing
    // identifier (verified live on lite-dev, 2026-06-10).
    if (!cloudId) return { full: false, answers: {} };

    client = await (deps?.createClient ?? defaultCreateClient)();
    await client.initialize(
      {
        attributes: { installContext: `ari:cloud:confluence::site/${cloudId}` },
        identifiers: { accountId: context?.accountId },
      },
      { environment: mapEnvironment(context?.environmentType) },
    );

    const flagClient = client;
    const answers: Answers = {};
    for (const name of PIGGYBACK_FLAGS) {
      const value = evaluatedFlag(flagClient, name);
      if (value !== undefined) answers[name] = value;
    }
    // Only flags the configuration really holds are saved; an empty
    // configuration saves nothing, so the next load asks again.
    if (Object.keys(answers).length) saveDayAnswers(cloudId, answers, deps);
    return { full: flagClient.checkFlag(FULL_FLAG, false), answers };
  } catch (e) {
    console.debug('[session-replay] off: evaluation failed', e);
    return { full: false, answers: {} };
  } finally {
    try {
      client?.shutdown();
    } catch {
      // shutdown is best-effort cleanup
    }
  }
}

export async function readWithSessionReplayFlags(name: PiggybackFlag, deps?: ReadDeps): Promise<boolean> {
  let cloudId: string | undefined;
  try {
    cloudId = (await (deps?.getForgeContext ?? getContext)())?.cloudId;
    const saved = cloudId ? readDayAnswers(cloudId, deps) : null;
    if (saved && name in saved) return saved[name] === true;
  } catch {
    // No context: the read below fails closed on its own.
  }
  const { answers } = await readFlagsOnce(deps);
  if (name in answers) return answers[name] === true;
  if (!cloudId) return false;
  // This iframe's read failed or came back empty (off for now). Another
  // macro on the page may have read it meanwhile, or may still: take that
  // answer, so every macro ends with the same one (round 7, mixed page).
  const saved = readDayAnswers(cloudId, deps);
  if (saved && name in saved) return saved[name] === true;
  return nextSavedAnswer(cloudId, name, deps);
}

export function resetSessionReplayFlagsForTests(): void {
  flagRead = null;
}

export async function getSessionReplayConfig(deps?: ReadDeps): Promise<SessionReplayConfig> {
  return (await readFlagsOnce(deps)).full ? { percent: 100, source: 'targeted' } : OFF;
}
