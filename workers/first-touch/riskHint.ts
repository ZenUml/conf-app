// Insert hint for Lite sites that Atlassian will soon uninstall (docs/features/insert-hint.md, "Sites with an
// inactive licence"). Owner decision 2026-12-08: the licence is inactive and the app is still installed, so the site
// gets the hint while it can still be used.
//
// Writes the same KV record as a new install (insertHint.ts), with its own `source`. So Lite Rule 4 pauses these
// sites too, and the hand-kept flag rules need no change.

import { INSERT_HINT_AUTO_PRODUCTS, insertHintAutoKey, type InsertHintAutoRecord } from "../../functions/service/insertHintAuto";
import { isCalendarDate } from "../../functions/service/liteLicenceInactive";
import type { Env } from "./index";
import { CONTROL_2026_12_07, readPaywallSites, sha256Hex } from "./insertHint";
import { BUG_BOUNTY_HOST, INTERNAL_HOST, type Licence } from "./logic";

// New sites in one run; above this nothing is written. Between 2026-12-08 and 2026-12-31 the most was 3.
export const MAX_NEW = 10;
const HOST = /^([a-z0-9][a-z0-9-]*)\.atlassian\.net$/;

/** The latest licence row of each site in `atRisk` (cloudIds). */
function latestRows(rows: unknown, atRisk: Set<string>): Map<string, Licence> {
  const latest = new Map<string, Licence>();
  for (const r of Array.isArray(rows) ? (rows as (Licence | null)[]) : []) {
    const cloudId = String(r?.cloudId ?? "").trim().toLowerCase();
    if (!r || !atRisk.has(cloudId)) continue;
    const known = latest.get(cloudId);
    if (!known || (r.maintenanceEndDate ?? "") > (known.maintenanceEndDate ?? "")) latest.set(cloudId, r);
  }
  return latest;
}

/** The stored record when this step fully understands it and it names this site; null for any other value. */
function readRecord(raw: string, cloudId: string): InsertHintAutoRecord | null {
  try {
    const v = JSON.parse(raw) as Partial<InsertHintAutoRecord> | null;
    const known = Array.isArray(v?.products) && v.products.every((p) => INSERT_HINT_AUTO_PRODUCTS.includes(p));
    return known && String(v?.cloud_id ?? "").trim().toLowerCase() === cloudId ? (v as InsertHintAutoRecord) : null;
  } catch {
    return null;
  }
}

/**
 * Enables the hint for the sites in `atRisk`, the result of syncLiteNotices (null = it could not tell). Writes only for a
 * licence that ended on or after RISK_HINT_SINCE; earlier ones are on the hand-kept rules. Without that date it only
 * counts. Never throws, never removes a record, and logs counts only: Worker logs must not name sites.
 */
export async function syncRiskHints(env: Env, rows: unknown, atRisk: Set<string> | null, now: Date): Promise<void> {
  const since = env.RISK_HINT_SINCE ?? "";
  const write = isCalendarDate(since) && env.DRY_RUN !== "1";
  const skipped = { beforeSince: 0, internal: 0, control: 0, paywall: 0, welcomePilot: 0, badHost: 0, badRecord: 0 };
  const log = (o: object) => console.log(JSON.stringify({ event: "uninstall_risk_hint", write, ...o }));
  try {
    const paywall = await readPaywallSites(env.KV);
    if (!atRisk || !paywall) { log({ refused: atRisk ? "paywall list" : "risk list" }); return; }

    let already = 0;
    const add: { key: string; record: InsertHintAutoRecord }[] = [];
    for (const [cloudId, r] of latestRows(rows, atRisk)) {
      const host = String(r.cloudSiteHostname ?? "").trim().toLowerCase();
      const site = HOST.exec(host)?.[1];
      if (!site) { skipped.badHost++; continue; }
      if (INTERNAL_HOST.test(host) || BUG_BOUNTY_HOST.test(host)) { skipped.internal++; continue; }
      if (CONTROL_2026_12_07.has(await sha256Hex(cloudId))) { skipped.control++; continue; }
      if (paywall.has(site)) { skipped.paywall++; continue; }
      const key = insertHintAutoKey(site);
      const raw = await env.KV.get(key);
      const previous = raw === null ? null : readRecord(raw, cloudId);
      if (raw !== null && !previous) { skipped.badRecord++; continue; }
      if (previous?.products.includes("lite")) { already++; continue; }
      if (since && String(r.maintenanceEndDate ?? "").slice(0, 10) < since) { skipped.beforeSince++; continue; }
      // The welcome pilot reads this record as proof of a new install (functions/service/welcomePilot.ts).
      if (await env.KV.get(`welcome:pilot:v1:${site}`)) { skipped.welcomePilot++; continue; }
      add.push({ key, record: {
        enabled_at: now.toISOString(), cloud_id: cloudId, ...previous,
        // Also on a Diagramly record: with "first-touch" and its start date, the pilot would take this old Lite site for a new one.
        products: [...(previous?.products ?? []), "lite"], source: "uninstall-risk",
      } });
    }

    const refused = add.length > MAX_NEW ? "over cap" : undefined;
    let failed = 0;
    if (write && !refused) for (const a of add) await env.KV.put(a.key, JSON.stringify(a.record)).catch(() => failed++);
    log({ atRisk: atRisk.size, add: add.length, already, skipped, refused, failed: failed || undefined });
  } catch {
    console.error("uninstall-risk-hint: step failed, nothing more changed");
  }
}
