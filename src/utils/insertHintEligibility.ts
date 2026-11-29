import globals from '@/model/globals';
import { isInsertHintEnabled } from '@/apis/aiTitleFeatureFlag';
import { forgeRequest } from '@/utils/requestUtil';
import { markInsertHintCreator } from '@/utils/insertHint';

/**
 * The asynchronous half of the insert-hint gate. The synchronous half
 * (isInsertHintPendingNow) has already picked the banner for this load; the
 * host keeps the frame empty until this resolves and shows the strip only on
 * `eligible`.
 *
 * - `flag-off`: the site is not on the `insert-hint-enabled` rollout list.
 * - `has-created`: this person has created a diagram of this app here; the
 *   strip teaches inserting one, so it is not for them. Remembered locally.
 * - `unknown`: the search failed or answered with an error; do not show.
 */
export type InsertHintEligibility = 'eligible' | 'flag-off' | 'has-created' | 'unknown';

/** CQL for diagrams of this variant's custom-content types created by the viewer. */
export function buildInsertHintCreatorCql(types: string[]): string {
  return `(${types.map((t) => `type="${t}"`).join(' or ')}) and creator = currentUser()`;
}

export async function resolveInsertHintEligibility(): Promise<InsertHintEligibility> {
  if (!(await isInsertHintEnabled())) return 'flag-off';
  try {
    const types = globals.apWrapper.getMacroContentTypes();
    if (!types.length) return 'unknown';
    const cql = buildInsertHintCreatorCql(types);
    // Runs as the viewer, so it only sees content the viewer can see. One hit
    // is enough. forgeRequest returns a 4xx JSON envelope as data, so a body
    // without a results array is an error, never "created nothing".
    const search: any = await forgeRequest(`/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=1`);
    if (!Array.isArray(search?.results)) return 'unknown';
    if (search.results.length > 0) {
      markInsertHintCreator();
      return 'has-created';
    }
    return 'eligible';
  } catch (e) {
    console.warn('[insert-hint] creator search failed', e);
    return 'unknown';
  }
}
