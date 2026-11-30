import { getLocalState, setLocalState } from '@/utils/window';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { isEditLocation } from '@/utils/teamShare';

/**
 * "Insert a diagram" hint strip (page banner, edit mode). Per account per
 * browser, per site (getLocalStorageKey adds the domain): at most
 * INSERT_HINT_MAX_IMPRESSIONS impressions per INSERT_HINT_CYCLE_DAYS-day cycle;
 * a dismissal hides it for the same number of days, then a new cycle starts.
 * Creators who made a diagram recently are skipped until it turns that old
 * (`activeUntil`).
 *
 * Every helper is best-effort. The strip must never strand a banner frame: on a
 * storage failure it degrades to "no strip".
 */
export const INSERT_HINT_STATE_KEY = 'insert_hint_state';
export const INSERT_HINT_MAX_IMPRESSIONS = 3;
export const INSERT_HINT_CYCLE_DAYS = 30;
const CYCLE_MS = INSERT_HINT_CYCLE_DAYS * 24 * 60 * 60 * 1000;

interface InsertHintUser {
  /** Impressions in the current cycle. */
  impressions: number;
  /** When the current cycle started (first impression of the cycle). */
  cycleStart?: string;
  /** Hides the strip for INSERT_HINT_CYCLE_DAYS days. */
  dismissedAt?: string;
  /** Newest diagram's creation date plus the cycle: no search or strip before then. */
  activeUntil?: string;
  /** Legacy (before 2026-11-30): "has created, never show again". Ignored. */
  creator?: boolean;
}
interface InsertHintState {
  users: Record<string, InsertHintUser>;
}

function isOlderThanCycle(iso: string | undefined, now: number): boolean {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) && now - t >= CYCLE_MS;
}

/** The user as of `now`: an expired cycle or dismissal starts a fresh cycle. */
function currentCycle(user: InsertHintUser, now: number): InsertHintUser {
  if (isOlderThanCycle(user.cycleStart, now) || isOlderThanCycle(user.dismissedAt, now)) {
    return { ...user, impressions: 0, cycleStart: undefined, dismissedAt: undefined };
  }
  return user;
}

function productAllowed(): boolean {
  const p = import.meta.env.PRODUCT_TYPE;
  return p === 'lite' || p === 'full' || p === 'diagramly';
}

function readUser(accountId: string): InsertHintUser {
  const state: InsertHintState = getLocalState(INSERT_HINT_STATE_KEY, { users: {} });
  return state?.users?.[accountId] ?? { impressions: 0 };
}

function writeUser(accountId: string, user: InsertHintUser): void {
  const state: InsertHintState = getLocalState(INSERT_HINT_STATE_KEY, { users: {} });
  setLocalState(INSERT_HINT_STATE_KEY, { users: { ...(state?.users ?? {}), [accountId]: user } });
}

/**
 * Synchronous gate for the page-banner host: editor, Lite/Full/Diagramly (not
 * AsyncAPI), a known account, not in a dismissal window, not inside a recent
 * creator's `activeUntil`, fewer than three impressions in this cycle. The
 * asynchronous checks (rollout flag, newest diagram's date) run after this in
 * insertHintEligibility.
 */
export function isInsertHintPendingNow(accountId: string | undefined = forgeGlobal.forgeContext?.accountId): boolean {
  try {
    if (!productAllowed() || !accountId) return false;
    if (!isEditLocation(forgeGlobal.forgeContext?.extension?.location)) return false;
    const now = Date.now();
    const raw = readUser(accountId);
    const activeUntil = raw.activeUntil ? Date.parse(raw.activeUntil) : NaN;
    if (Number.isFinite(activeUntil) && now < activeUntil) return false;
    const user = currentCycle(raw, now);
    return !user.dismissedAt && user.impressions < INSERT_HINT_MAX_IMPRESSIONS;
  } catch (e) {
    console.warn('[insert-hint] failed to read state', e);
    return false;
  }
}

/** Count one impression in the current cycle. Returns the new count (0 when it could not be saved). */
export function recordInsertHintImpression(accountId: string | undefined = forgeGlobal.forgeContext?.accountId): number {
  try {
    if (!accountId) return 0;
    const now = Date.now();
    const user = currentCycle(readUser(accountId), now);
    const impressions = user.impressions + 1;
    writeUser(accountId, { ...user, impressions, cycleStart: user.cycleStart ?? new Date(now).toISOString() });
    return impressions;
  } catch (e) {
    console.warn('[insert-hint] failed to record impression', e);
    return 0;
  }
}

export function markInsertHintDismissed(accountId: string | undefined = forgeGlobal.forgeContext?.accountId): void {
  try {
    if (!accountId) return;
    const now = Date.now();
    const user = currentCycle(readUser(accountId), now);
    writeUser(accountId, {
      ...user,
      cycleStart: user.cycleStart ?? new Date(now).toISOString(),
      dismissedAt: new Date(now).toISOString(),
    });
  } catch (e) {
    console.warn('[insert-hint] failed to record dismissal', e);
  }
}

/**
 * This account created a diagram recently: skip the search and the strip until
 * `untilMs` (newest diagram's creation time plus the cycle).
 */
export function markInsertHintActiveUntil(
  untilMs: number,
  accountId: string | undefined = forgeGlobal.forgeContext?.accountId,
): void {
  try {
    if (!accountId || !Number.isFinite(untilMs)) return;
    writeUser(accountId, { ...readUser(accountId), activeUntil: new Date(untilMs).toISOString() });
  } catch (e) {
    console.warn('[insert-hint] failed to record active creator', e);
  }
}
