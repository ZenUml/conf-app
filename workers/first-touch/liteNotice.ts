// Keeps the macro notice keys `lite-licence-inactive:<cloudId>` (functions/service/liteLicenceInactive.ts) in step
// with the Lite licence export. Same rule as .claude/skills/uninstall-risk/scripts/risk_core.py `classify`, but
// grouped by cloudId (what the key names) and without an install list: the date window and the key's expiry
// stand in for it.

import { isCalendarDate, LITE_LICENCE_INACTIVE_PREFIX, liteLicenceInactiveKey } from "../../functions/service/liteLicenceInactive";
import type { Env } from "./index";
import type { Licence } from "./logic";

const UNINSTALL_AFTER_DAYS = 60;
// Predicted uninstall dates that get a key. Ahead: 60 days, so every licence that has ended by today is covered.
// Back: 14 days of slack for a site Atlassian has not removed yet. Without an install list, anything older would
// put keys on sites that uninstalled long ago.
const WINDOW_AHEAD_DAYS = UNINSTALL_AFTER_DAYS;
const WINDOW_BACK_DAYS = 14;
// Writes plus deletes in one run; above this nothing changes. It leaves room under the Worker's per-run
// KV operation limit (1,000) for the rest of the run.
export const MAX_CHANGES = 500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86400_000).toISOString().slice(0, 10);
// The key lives through the last day of the window: it expires when that day is over (UTC).
const expiryFor = (date: string) => Date.parse(addDays(date, WINDOW_BACK_DAYS + 1)) / 1000;

export interface NoticeKey { name: string; expiration?: number }
export interface NoticePlan {
  /** The export cannot be relied on: nothing is written or deleted. */
  untrusted: boolean;
  put: { cloudId: string; date: string }[];
  delete: string[];
  /** cloudIds of existing keys that stay as they are. */
  keep: string[];
  /** badCloudId counts licence rows that are not active; the others count sites. */
  skipped: { badCloudId: number; noEndDate: number; outOfWindow: number };
}

/** Licence export + existing keys + time -> what to change. No I/O. */
export function planLiteNotices(rows: unknown, keys: NoticeKey[], now: Date): NoticePlan {
  const existing = new Map(keys
    .filter((k) => k.name.startsWith(LITE_LICENCE_INACTIVE_PREFIX))
    .map((k) => [k.name.slice(LITE_LICENCE_INACTIVE_PREFIX.length), k.expiration]));
  const plan: NoticePlan = { untrusted: false, put: [], delete: [], keep: [], skipped: { badCloudId: 0, noEndDate: 0, outOfWindow: 0 } };
  const licences = Array.isArray(rows) ? (rows as (Licence | null)[]) : [];
  if (!licences.some((r) => r?.status === "active")) return { ...plan, untrusted: true, keep: [...existing.keys()] };

  const active = new Set<string>();
  const latestEnd = new Map<string, string>();
  for (const r of licences) {
    if (!r) continue;
    const cloudId = String(r.cloudId ?? "").trim().toLowerCase();
    if (!UUID.test(cloudId)) {
      if (r.status !== "active") plan.skipped.badCloudId++;
    } else if (r.status === "active") {
      active.add(cloudId);
    } else {
      const end = String(r.maintenanceEndDate ?? "").slice(0, 10);
      const known = latestEnd.get(cloudId) ?? "";
      latestEnd.set(cloudId, end > known ? end : known);
    }
  }

  const today = now.toISOString().slice(0, 10);
  const [first, last] = [addDays(today, -WINDOW_BACK_DAYS), addDays(today, WINDOW_AHEAD_DAYS)];
  for (const [cloudId, end] of latestEnd) {
    if (active.has(cloudId)) continue;
    if (!isCalendarDate(end)) { plan.skipped.noEndDate++; continue; }
    const date = addDays(end, UNINSTALL_AFTER_DAYS);
    if (date < first || date > last) plan.skipped.outOfWindow++;
    // The expiry follows from the date, so an equal expiry means the key is already right.
    else if (existing.get(cloudId) !== expiryFor(date)) plan.put.push({ cloudId, date });
  }
  const written = new Set(plan.put.map((p) => p.cloudId));
  for (const cloudId of existing.keys()) {
    if (active.has(cloudId)) plan.delete.push(cloudId);
    else if (!written.has(cloudId)) plan.keep.push(cloudId);
  }
  return plan;
}

/** The only write path: `date` null deletes. */
export async function setLiteNotice(kv: KVNamespace, cloudId: string, date: string | null): Promise<void> {
  const key = liteLicenceInactiveKey(cloudId);
  if (!UUID.test(key.slice(LITE_LICENCE_INACTIVE_PREFIX.length))) throw new Error("lite notice: not a cloudId");
  if (date === null) return kv.delete(key);
  if (!isCalendarDate(date)) throw new Error("lite notice: not a calendar date");
  await kv.put(key, JSON.stringify({ predictedUninstall: date }), { expiration: expiryFor(date) });
}

/** Never throws. Logs counts only: Worker logs must not name sites. */
export async function syncLiteNotices(env: Env, rows: unknown, now: Date): Promise<void> {
  try {
    const keys: NoticeKey[] = [];
    let cursor: string | undefined;
    do {
      const page = await env.KV.list({ prefix: LITE_LICENCE_INACTIVE_PREFIX, cursor });
      keys.push(...page.keys);
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);

    const plan = planLiteNotices(rows, keys, now);
    const changes = [...plan.put, ...plan.delete.map((cloudId) => ({ cloudId, date: null }))];
    const write = env.LITE_NOTICE_WRITE === "1" && env.DRY_RUN !== "1";
    const refused = plan.untrusted ? "untrusted export" : changes.length > MAX_CHANGES ? "over cap" : undefined;
    let failed = 0;
    if (write && !refused) {
      for (const c of changes) await setLiteNotice(env.KV, c.cloudId, c.date).catch(() => failed++);
    }
    console.log(JSON.stringify({
      event: "lite_licence_notice", write, put: plan.put.length, delete: plan.delete.length, keep: plan.keep.length,
      skipped: plan.skipped, refused, failed: failed || undefined,
    }));
  } catch {
    console.error("lite-licence-notice: step failed, nothing more changed");
  }
}
