import globals from '@/model/globals';
import { resolveInsertHintRollout, type InsertHintRollout } from '@/apis/aiTitleFeatureFlag';
import { forgeRequest } from '@/utils/requestUtil';
import { INSERT_HINT_CYCLE_DAYS, markInsertHintActiveUntil } from '@/utils/insertHint';

/**
 * The asynchronous half of the insert-hint gate. The synchronous half
 * (isInsertHintPendingNow) has already picked the banner for this load; the
 * host keeps the frame empty until this resolves and shows the strip only on
 * `eligible`.
 *
 * - `flag-off`: the site is not on the `insert-hint-enabled` rollout list,
 *   neither by a site rule nor as a new install (resolveInsertHintRollout).
 * - `eligible`: never created a diagram of this app here (`never_creator`), or
 *   the newest one is more than INSERT_HINT_CYCLE_DAYS days old (`lapsed_creator`).
 * - `active-creator`: created a diagram within the cycle; not shown. Remembered
 *   until that diagram turns the cycle old (`activeUntil`).
 * - `unknown`: the search failed, answered with an error or lacked a creation
 *   date; do not show.
 */
export type InsertHintAudience = 'never_creator' | 'lapsed_creator';
export type InsertHintEligibility =
  | { status: 'eligible'; audience: InsertHintAudience; rollout: InsertHintRollout }
  | { status: 'active-creator' }
  | { status: 'flag-off' }
  | { status: 'unknown' };

const CYCLE_MS = INSERT_HINT_CYCLE_DAYS * 24 * 60 * 60 * 1000;

/** CQL for the viewer's diagrams of this variant's custom-content types, newest first. */
export function buildInsertHintCreatorCql(types: string[]): string {
  return `(${types.map((t) => `type="${t}"`).join(' or ')}) and creator = currentUser() order by created desc`;
}

export async function resolveInsertHintEligibility(): Promise<InsertHintEligibility> {
  const rollout = await resolveInsertHintRollout();
  if (!rollout) return { status: 'flag-off' };
  try {
    const types = globals.apWrapper.getMacroContentTypes();
    if (!types.length) return { status: 'unknown' };
    const cql = buildInsertHintCreatorCql(types);
    // Runs as the viewer, so it only sees content the viewer can see. The
    // newest hit is enough. forgeRequest returns a 4xx JSON envelope as data,
    // so a body without a results array is an error, never "created nothing".
    const search: any = await forgeRequest(
      `/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=1&expand=content.history`,
    );
    if (!Array.isArray(search?.results)) return { status: 'unknown' };
    if (search.results.length === 0) return { status: 'eligible', audience: 'never_creator', rollout };
    const created = Date.parse(search.results[0]?.content?.history?.createdDate);
    if (!Number.isFinite(created)) return { status: 'unknown' };
    const activeUntil = created + CYCLE_MS;
    if (Date.now() < activeUntil) {
      markInsertHintActiveUntil(activeUntil);
      return { status: 'active-creator' };
    }
    return { status: 'eligible', audience: 'lapsed_creator', rollout };
  } catch (e) {
    console.warn('[insert-hint] creator search failed', e);
    return { status: 'unknown' };
  }
}
