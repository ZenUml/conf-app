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
 * default false). No memoization: the caller (`_initMixpanel`) runs once per
 * iframe load, so Console changes apply on the next iframe mount.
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
 * Flags answered by the session-replay initialize, so they cost no request of
 * their own: the viewer already downloads the flag configuration here once per
 * iframe (#1575, Division decision 2026-12-10: one combined read). An iframe that
 * never initializes analytics never gets an answer; callers treat that as off.
 */
const PIGGYBACK_FLAGS = ['diagram-comments-enabled'] as const;
type PiggybackFlag = (typeof PIGGYBACK_FLAGS)[number];
let publishAnswers: (answers: Partial<Record<PiggybackFlag, boolean>>) => void = () => {};
let answers = new Promise<Partial<Record<PiggybackFlag, boolean>>>((resolve) => { publishAnswers = resolve; });

/**
 * The answers are also kept for the UTC day, per site, in the app origin's
 * localStorage. A repeat view of a macro sends no kept analytics event
 * (macro_viewed repeats are sampled at 1%), so it never initializes; it reads
 * the answer an earlier view saved today instead of making a request of its
 * own. A new UTC day ignores the saved answer, so the first view of the day
 * reads the flag again: turning the flag on or off reaches readers by the next
 * UTC day at the latest (Division decision 2026-12-10). Only a successful
 * evaluation is saved.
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

function readDayAnswers(cloudId: string, deps?: DayDeps): Partial<Record<PiggybackFlag, boolean>> | null {
  try {
    const storage = deps?.storage === undefined ? defaultDayStorage() : deps.storage;
    const raw = storage?.getItem(`${FLAGS_OF_DAY_PREFIX}:${cloudId}`);
    if (!raw) return null;
    const record = JSON.parse(raw) as { d?: string; f?: Partial<Record<PiggybackFlag, boolean>> };
    return record?.d === utcDay((deps?.clock ?? Date.now)()) && record.f ? record.f : null;
  } catch {
    return null;
  }
}

function saveDayAnswers(cloudId: string, flags: Partial<Record<PiggybackFlag, boolean>>, deps?: DayDeps): void {
  try {
    const storage = deps?.storage === undefined ? defaultDayStorage() : deps.storage;
    storage?.setItem(`${FLAGS_OF_DAY_PREFIX}:${cloudId}`, JSON.stringify({ d: utcDay((deps?.clock ?? Date.now)()), f: flags }));
  } catch {
    // Storage unavailable: this iframe still has its own answer.
  }
}

export async function readWithSessionReplayFlags(
  name: PiggybackFlag,
  deps?: DayDeps & { getForgeContext?: () => Promise<{ cloudId?: string } | undefined> },
): Promise<boolean> {
  try {
    const cloudId = (await (deps?.getForgeContext ?? getContext)())?.cloudId;
    const saved = cloudId ? readDayAnswers(cloudId, deps) : null;
    if (saved && name in saved) return saved[name] === true;
  } catch {
    // No context: wait for this iframe's own initialize.
  }
  return answers.then((all) => all[name] === true);
}

export function resetSessionReplayFlagsForTests(): void {
  answers = new Promise((resolve) => { publishAnswers = resolve; });
}

export async function getSessionReplayConfig(deps?: DayDeps & {
  createClient?: () => Promise<FlagClient>;
  getForgeContext?: () => Promise<{ cloudId?: string; accountId?: string; environmentType?: string } | undefined>;
}): Promise<SessionReplayConfig> {
  let client: FlagClient | undefined;
  try {
    const context = await (deps?.getForgeContext ?? getContext)();
    const cloudId = context?.cloudId;
    if (!cloudId) {
      // Fail-closed: without a cloudId there is no install to target
      // (standalone dev, or an unexpected context shape). The Custom UI context
      // has NO `installContext` field — the install ARI is constructed from
      // cloudId and passed as an ATTRIBUTE, with accountId as the bucketing
      // identifier (verified live on lite-dev, 2026-06-10).
      publishAnswers({});
      return OFF;
    }

    client = await (deps?.createClient ?? defaultCreateClient)();
    await client.initialize(
      {
        attributes: { installContext: `ari:cloud:confluence::site/${cloudId}` },
        identifiers: { accountId: context?.accountId },
      },
      { environment: mapEnvironment(context?.environmentType) },
    );

    const flagClient = client;
    const flags = Object.fromEntries(PIGGYBACK_FLAGS.map((name) => [name, flagClient.checkFlag(name, false)]));
    saveDayAnswers(cloudId, flags, deps);
    publishAnswers(flags);
    return flagClient.checkFlag(FULL_FLAG, false) ? { percent: 100, source: 'targeted' } : OFF;
  } catch (e) {
    console.debug('[session-replay] off: evaluation failed', e);
    publishAnswers({});
    return OFF;
  } finally {
    try {
      client?.shutdown();
    } catch {
      // shutdown is best-effort cleanup
    }
  }
}
