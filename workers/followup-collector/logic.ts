// Pure functions for the credential self-check. No I/O.

// Every Worker secret the manifest may name. The spec keeps this list and the manifest in step.
export const SECRET_NAMES = [
  "FORGE_EMAIL", "FORGE_API_TOKEN",
  "MARKETPLACE_EMAIL", "MARKETPLACE_TOKEN",
  "JSM_EMAIL", "JSM_API_TOKEN",
  "MIXPANEL_SA_USER", "MIXPANEL_SA_SECRET",
  "GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN",
  "AIRTABLE_PAT",
] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

export type Status = "ok" | "missing" | "failed" | "expiring";

export interface ManifestEntry {
  name: string;
  system: string;
  secrets: SecretName[];
  probe: string;
  stored_in: "worker-secret" | "github-secret";
  rotate_at: string;
  expires_on: string | null;
  note: string;
}

export interface ProbeResult {
  ok: boolean;
  httpStatus?: number;
  detail?: string;
}

export interface Verdict {
  status: Status;
  detail?: string;
}

export const EXPIRY_WARNING_DAYS = 30;
const DAY_MS = 86_400_000;

export function missingSecrets(entry: ManifestEntry, env: Partial<Record<string, unknown>>): string[] {
  return entry.secrets.filter((name) => typeof env[name] !== "string" || (env[name] as string) === "");
}

function expiryVerdict(expiresOn: string | null, today: string): Verdict {
  if (!expiresOn) return { status: "ok", detail: "expiry unknown" };
  const days = Math.round((Date.parse(expiresOn + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / DAY_MS);
  if (days <= EXPIRY_WARNING_DAYS) {
    return { status: "expiring", detail: days < 0 ? `expired ${-days} day(s) ago` : `expires in ${days} day(s)` };
  }
  return { status: "ok" };
}

// `today` is a UTC calendar date (YYYY-MM-DD). A secret that is absent or empty wins over any probe result.
export function evaluate(entry: ManifestEntry, env: Partial<Record<string, unknown>>, probe: ProbeResult | undefined, today: string): Verdict {
  const missing = missingSecrets(entry, env);
  if (missing.length) return { status: "missing", detail: `missing: ${missing.join(", ")}` };
  if (entry.probe === "none") return expiryVerdict(entry.expires_on, today);
  if (!probe) return { status: "failed", detail: "probe did not run" };
  if (!probe.ok) return { status: "failed", detail: probe.detail };
  const expiry = expiryVerdict(entry.expires_on, today);
  return expiry.status === "expiring" ? expiry : { status: "ok" };
}

// ok never alerts. missing alerts once, when a working credential disappears. failed and expiring alert on a
// change of status, then again as a daily reminder at 22:00 UTC.
export function shouldAlert(status: Status, previous: Status | undefined, hourUtc: number): boolean {
  if (status === "ok") return false;
  if (status === "missing") return previous === "ok";
  return previous !== status || hourUtc === 22;
}

export interface AlertRow {
  name: string;
  status: Status;
  http_status: number | null;
  detail: string | null;
  expires_on: string | null;
  rotate_at: string;
}

export function alertEmail(rows: AlertRow[], nowIso: string): { subject: string; text: string } {
  const subject = `Credential check: ${rows.length} need attention (${rows.map((r) => r.name).join(", ")})`;
  const blocks = rows.map((r) => [
    `${r.name}: ${r.status}`,
    `  http status: ${r.http_status ?? "n/a"}`,
    `  detail: ${r.detail ?? "none"}`,
    `  expires on: ${r.expires_on ?? "unknown"}`,
    `  rotate at: ${r.rotate_at}`,
  ].join("\n"));
  const text = [`Credential self-check at ${nowIso}.`, "", ...blocks.flatMap((b) => [b, ""]),
    "Status history: SELECT name,status,http_status,detail,checked_at FROM credential_health ORDER BY checked_at DESC;"].join("\n");
  return { subject, text };
}

const b64 = (s: string) => {
  let bin = "";
  for (const byte of new TextEncoder().encode(s)) bin += String.fromCharCode(byte);
  return btoa(bin);
};

// Plain-text RFC 2822 message, base64url-encoded for the Gmail API `raw` field.
export function mime(from: string, to: string, subject: string, text: string): string {
  const msg = [
    `From: ${from}`, `To: ${to}`, `Subject: =?UTF-8?B?${b64(subject)}?=`, "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "",
    b64(text).replace(/.{1,76}/g, "$&\r\n"),
  ].join("\r\n");
  return b64(msg).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---- Feedback snapshot (slice 1): pure helpers ----

export const WINDOW_DAYS = 35;
export const PAGE_CAP = 30;
export const RETENTION_DAYS_STATUS = 90;
export type SourceStatusValue = "ok" | "empty" | "failed" | "missing" | "partial";

export interface FeedbackItem {
  source: string;
  source_id: string;
  occurred_at: string;
  product: string | null;
  cloud_id: string | null;
  kind: string | null;
  text: string | null;
  meta: string | null;
}

// The last 35 days ending today, as UTC calendar dates.
export function feedbackWindow(now: Date): { from: string; to: string } {
  const to = now.toISOString().slice(0, 10);
  const from = new Date(Date.parse(to + "T00:00:00Z") - WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
  return { from, to };
}

// Gmail search wants YYYY/MM/DD. `before:` is exclusive, so the caller passes window_to + 1 day.
export function gmailDate(isoDate: string, addDays = 0): string {
  return new Date(Date.parse(isoDate + "T00:00:00Z") + addDays * DAY_MS).toISOString().slice(0, 10).replace(/-/g, "/");
}

export async function sha256Hex(s: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface MarketplaceRow {
  addonKey?: string; date?: string; feedbackType?: string; reasonKey?: string; reason?: string;
  message?: string; appEntitlementNumber?: string; cloudId?: string;
}

export async function marketplaceItem(row: MarketplaceRow): Promise<FeedbackItem> {
  const id = [row.addonKey, row.date, row.appEntitlementNumber, row.feedbackType, row.reasonKey].map((v) => v ?? "").join("|");
  return {
    source: "marketplace_feedback", source_id: await sha256Hex(id), occurred_at: row.date ?? "",
    product: row.addonKey ?? null, cloud_id: row.cloudId ?? null, kind: row.feedbackType ?? null,
    text: row.message ?? null,
    meta: JSON.stringify({ reasonKey: row.reasonKey ?? null, reason: row.reason ?? null, appEntitlementNumber: row.appEntitlementNumber ?? null }),
  };
}

export interface JsmIssue { key: string; fields?: { updated?: string; created?: string; status?: { name?: string }; issuetype?: { name?: string } } }

// Metadata only. Summary, description, reporter and comments are never requested or read.
export function jsmItem(issue: JsmIssue): FeedbackItem {
  const f = issue.fields ?? {};
  return {
    source: "jsm_zen", source_id: issue.key, occurred_at: f.updated ?? "", product: null, cloud_id: null,
    kind: f.status?.name ?? null, text: null, meta: JSON.stringify({ created: f.created ?? null, issuetype: f.issuetype?.name ?? null }),
  };
}

// Gmail gives no thread date without threads.get, so occurred_at is the time of first sight.
export function gmailItem(thread: { id: string; historyId?: string }, firstSeenIso: string): FeedbackItem {
  return {
    source: "gmail_support", source_id: thread.id, occurred_at: firstSeenIso, product: null, cloud_id: null, kind: null, text: null,
    meta: JSON.stringify({ historyId: thread.historyId ?? null }),
  };
}

// firstPageFailed: nothing was read. laterFailure: a page failed after earlier pages succeeded. capHit: stopped at the page cap.
export function decideStatus(o: { missing: boolean; firstPageFailed: boolean; laterFailure: boolean; capHit: boolean; count: number }): SourceStatusValue {
  if (o.missing) return "missing";
  if (o.firstPageFailed) return "failed";
  if (o.laterFailure || o.capHit) return "partial";
  return o.count > 0 ? "ok" : "empty";
}
