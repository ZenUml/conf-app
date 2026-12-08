/**
 * Lite licence inactive notice on the macro (item 236).
 *
 * The uninstall-risk patrol (.claude/skills/uninstall-risk/scripts/
 * lite_licence_inactive_kv.py) writes one KV_FEATURE_FLAGS key per Lite site
 * (by cloudId) whose free subscription was cancelled while the app is still
 * installed; GET /api/space-status, which every Lite macro render already
 * calls, returns it as `liteLicenceInactive`. The patrol deletes the key when
 * the site reactivates or uninstalls.
 *
 * Value: {"predictedUninstall":"YYYY-MM-DD"} — the day Atlassian is expected
 * to remove the app.
 */
export const LITE_LICENCE_INACTIVE_PREFIX = 'lite-licence-inactive:';

export interface LiteLicenceInactiveRecord {
  /** Calendar date (YYYY-MM-DD, UTC) Atlassian is expected to remove the app. */
  predictedUninstall: string;
}

/** KV key for a site, by its Atlassian cloudId (lowercase, as the uninstall-risk script writes it). */
export function liteLicenceInactiveKey(cloudId: string): string {
  return LITE_LICENCE_INACTIVE_PREFIX + cloudId.trim().toLowerCase();
}

/** Reads and validates the site's record; null when absent, malformed or on any KV failure. */
export async function readLiteLicenceInactive(
  kv: KVNamespace | undefined, cloudId: string,
): Promise<LiteLicenceInactiveRecord | null> {
  if (!kv) return null;
  try {
    return parseLiteLicenceInactive(await kv.get(liteLicenceInactiveKey(cloudId)));
  } catch (error) {
    console.error('lite-licence-inactive: KV read failed', error);
    return null;
  }
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date in YYYY-MM-DD form. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === value;
}

/** The stored record; null when missing or malformed (no notice). */
export function parseLiteLicenceInactive(raw: string | null): LiteLicenceInactiveRecord | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const date = (value as { predictedUninstall?: unknown }).predictedUninstall;
    if (!isCalendarDate(date)) return null;
    return { predictedUninstall: date };
  } catch {
    return null;
  }
}
