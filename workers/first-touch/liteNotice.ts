// Keeps the macro notice keys `lite-licence-inactive:<cloudId>` (functions/service/liteLicenceInactive.ts) in step
// with the Lite licence export and the Lite install list. Same rule as `classify` in
// .claude/skills/uninstall-risk/scripts/risk_core.py, by cloudId (what the key names).

import { isCalendarDate, LITE_LICENCE_INACTIVE_PREFIX, liteLicenceInactiveKey } from "../../functions/service/liteLicenceInactive";
import type { Env } from "./index";
import type { Licence } from "./logic";

const UNINSTALL_AFTER_DAYS = 60;
// Backstop only, for a worker that stops running: a key outlives its date (or today, if later) by 14 whole days.
const EXPIRY_GRACE_DAYS = 14;
// The export shows a new licence about a day after the install, so a reinstalled site has at first only its old
// inactive row. A site without a key gets one only while its licence ended this recently.
const NEW_KEY_MAX_DAYS_SINCE_END = 14;
// Writes plus deletes in one run; above this nothing changes. A normal run changes a few dozen at most.
export const MAX_CHANGES = 100;
const LITE_APP_ID = "8ad26115-211f-4216-971b-0540f606303d";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86400_000).toISOString().slice(0, 10);
const expiryFor = (date: string, today: string) => Date.parse(addDays(date > today ? date : today, EXPIRY_GRACE_DAYS + 1)) / 1000;

export interface NoticeKey { name: string; expiration?: number }
export interface NoticePlan {
  /** Set when an input cannot be relied on: nothing is written or deleted. */
  unusable?: "install list" | "licence export";
  put: { cloudId: string; date: string }[];
  delete: string[];
  /** cloudIds of existing keys that stay as they are. */
  keep: string[];
  /** badCloudId counts licence rows that are not active; the others count sites. */
  skipped: { badCloudId: number; noEndDate: number; notInstalled: number; endedLongAgo: number };
}

/**
 * Licence export + production cloudIds of the complete install list (null = not read) + existing keys + time
 * -> what to change. No I/O.
 */
export function planLiteNotices(rows: unknown, installs: Iterable<string> | null, keys: NoticeKey[], now: Date): NoticePlan {
  const existing = new Map(keys
    .filter((k) => k.name.startsWith(LITE_LICENCE_INACTIVE_PREFIX))
    .map((k) => [k.name.slice(LITE_LICENCE_INACTIVE_PREFIX.length), k.expiration]));
  const plan: NoticePlan = { put: [], delete: [], keep: [], skipped: { badCloudId: 0, noEndDate: 0, notInstalled: 0, endedLongAgo: 0 } };
  const installed = new Set([...(installs ?? [])].map((c) => c.toLowerCase()));
  const licences = Array.isArray(rows) ? (rows as (Licence | null)[]) : [];
  const unusable = !installed.size ? "install list" : !licences.some((r) => r?.status === "active") ? "licence export" : undefined;
  if (unusable) return { ...plan, unusable, keep: [...existing.keys()] };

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
  for (const [cloudId, end] of latestEnd) {
    if (active.has(cloudId)) continue;
    if (!installed.has(cloudId)) { plan.skipped.notInstalled++; continue; }
    if (!isCalendarDate(end)) { plan.skipped.noEndDate++; continue; }
    if (!existing.has(cloudId) && end < addDays(today, -NEW_KEY_MAX_DAYS_SINCE_END)) { plan.skipped.endedLongAgo++; continue; }
    const date = addDays(end, UNINSTALL_AFTER_DAYS);
    // The expiry follows from the date, so an equal expiry means the key is already right.
    if (existing.get(cloudId) !== expiryFor(date, today)) plan.put.push({ cloudId, date });
  }
  const written = new Set(plan.put.map((p) => p.cloudId));
  for (const cloudId of existing.keys()) {
    if (active.has(cloudId) || !installed.has(cloudId)) plan.delete.push(cloudId);
    else if (!written.has(cloudId)) plan.keep.push(cloudId);
  }
  return plan;
}

/**
 * Production cloudIds of every Lite installation. Throws unless the list is complete: the total read before, the
 * total on the last page and the number of unique installation ids are equal.
 */
async function readLiteInstalls(env: Env): Promise<Set<string>> {
  const page = async (first: number, after: string | null) => {
    const res = await fetch("https://api.atlassian.com/graphql", {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`${env.MARKETPLACE_EMAIL}:${env.MARKETPLACE_TOKEN}`),
        "Content-Type": "application/json", "User-Agent": "first-touch",
      },
      body: JSON.stringify({
        query: `query installs($filter: AppInstallationsByAppFilter!, $first: Int!, $after: String) {
          ecosystem { appInstallationsByApp(filter: $filter, first: $first, after: $after) {
            totalCount nodes { id installationContext appEnvironment { type } } pageInfo { hasNextPage endCursor } } } }`,
        variables: { filter: { apps: { ids: [`ari:cloud:ecosystem::app/${LITE_APP_ID}`] } }, first, after },
      }),
    });
    const body = await res.json<any>();
    if (!res.ok || body.errors) throw new Error("install list: GraphQL error");
    return body.data.ecosystem.appInstallationsByApp;
  };
  const before: number = (await page(1, null)).totalCount;
  const ids = new Set<string>();
  const production = new Set<string>();
  let after: string | null = null;
  let last: any;
  do {
    last = await page(100, after);
    for (const n of last.nodes) {
      const cloudId = /^ari:cloud:confluence::site\/([0-9a-f-]{36})$/.exec(n.installationContext ?? "")?.[1];
      const environment = n.appEnvironment?.type;
      if (!n.id || !cloudId || !environment) throw new Error("install list: incomplete installation");
      ids.add(n.id);
      if (environment === "PRODUCTION") production.add(cloudId);
    }
    after = last.pageInfo.endCursor;
  } while (last.pageInfo.hasNextPage);
  if (before !== last.totalCount || before !== ids.size) throw new Error("install list: counts differ");
  return production;
}

/** The only write path: `date` null deletes. */
export async function setLiteNotice(kv: KVNamespace, cloudId: string, date: string | null, now = new Date()): Promise<void> {
  const key = liteLicenceInactiveKey(cloudId);
  if (!UUID.test(key.slice(LITE_LICENCE_INACTIVE_PREFIX.length))) throw new Error("lite notice: not a cloudId");
  if (date === null) return kv.delete(key);
  if (!isCalendarDate(date)) throw new Error("lite notice: not a calendar date");
  await kv.put(key, JSON.stringify({ predictedUninstall: date }), { expiration: expiryFor(date, now.toISOString().slice(0, 10)) });
}

/**
 * Never throws. Logs counts only: Worker logs must not name sites.
 * Returns the cloudIds with an inactive licence and the app still installed, or null when that is not known.
 */
export async function syncLiteNotices(env: Env, rows: unknown, now: Date): Promise<Set<string> | null> {
  try {
    const keys: NoticeKey[] = [];
    let cursor: string | undefined;
    do {
      const page = await env.KV.list({ prefix: LITE_LICENCE_INACTIVE_PREFIX, cursor });
      keys.push(...page.keys);
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);

    const installed = await readLiteInstalls(env).catch(() => null);
    const plan = planLiteNotices(rows, installed, keys, now);
    const changes = [...plan.put, ...plan.delete.map((cloudId) => ({ cloudId, date: null }))];
    const write = env.LITE_NOTICE_WRITE === "1" && env.DRY_RUN !== "1";
    const refused = plan.unusable ? `unusable ${plan.unusable}` : changes.length > MAX_CHANGES ? "over cap" : undefined;
    let failed = 0;
    if (write && !refused) {
      for (const c of changes) await setLiteNotice(env.KV, c.cloudId, c.date, now).catch(() => failed++);
    }
    console.log(JSON.stringify({
      event: "lite_licence_notice", write, put: plan.put.length, delete: plan.delete.length, keep: plan.keep.length,
      skipped: plan.skipped, refused, failed: failed || undefined,
    }));
    return refused ? null : new Set([...plan.put.map((p) => p.cloudId), ...plan.keep]);
  } catch {
    console.error("lite-licence-notice: step failed, nothing more changed");
    return null;
  }
}
