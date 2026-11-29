import { getLocalState, setLocalState } from '@/utils/window';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { isEditLocation } from '@/utils/teamShare';

/**
 * "Insert a diagram" hint strip (page banner, edit mode). Per account per
 * browser, per site (getLocalStorageKey adds the domain): shown until dismissed
 * and at most INSERT_HINT_MAX_IMPRESSIONS times.
 *
 * Every helper is best-effort. The strip must never strand a banner frame: on a
 * storage failure it degrades to "no strip".
 */
export const INSERT_HINT_STATE_KEY = 'insert_hint_state';
export const INSERT_HINT_MAX_IMPRESSIONS = 3;

interface InsertHintUser {
  impressions: number;
  dismissedAt?: string;
  /** This account has created a diagram on this site: never show again. */
  creator?: boolean;
}
interface InsertHintState {
  users: Record<string, InsertHintUser>;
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
 * AsyncAPI), a known account, not dismissed, not a known diagram creator,
 * fewer than three impressions. The asynchronous checks (rollout flag, "has
 * this person ever created a diagram") run after this in insertHintEligibility.
 */
export function isInsertHintPendingNow(accountId: string | undefined = forgeGlobal.forgeContext?.accountId): boolean {
  try {
    if (!productAllowed() || !accountId) return false;
    if (!isEditLocation(forgeGlobal.forgeContext?.extension?.location)) return false;
    const user = readUser(accountId);
    return !user.dismissedAt && !user.creator && user.impressions < INSERT_HINT_MAX_IMPRESSIONS;
  } catch (e) {
    console.warn('[insert-hint] failed to read state', e);
    return false;
  }
}

/** Count one impression. Returns the new count (0 when it could not be saved). */
export function recordInsertHintImpression(accountId: string | undefined = forgeGlobal.forgeContext?.accountId): number {
  try {
    if (!accountId) return 0;
    const user = readUser(accountId);
    const impressions = user.impressions + 1;
    writeUser(accountId, { ...user, impressions });
    return impressions;
  } catch (e) {
    console.warn('[insert-hint] failed to record impression', e);
    return 0;
  }
}

export function markInsertHintDismissed(accountId: string | undefined = forgeGlobal.forgeContext?.accountId): void {
  try {
    if (!accountId) return;
    writeUser(accountId, { ...readUser(accountId), dismissedAt: new Date().toISOString() });
  } catch (e) {
    console.warn('[insert-hint] failed to record dismissal', e);
  }
}

/** Remember that this account has created a diagram here, so later loads skip the search. */
export function markInsertHintCreator(accountId: string | undefined = forgeGlobal.forgeContext?.accountId): void {
  try {
    if (!accountId) return;
    writeUser(accountId, { ...readUser(accountId), creator: true });
  } catch (e) {
    console.warn('[insert-hint] failed to record creator', e);
  }
}
