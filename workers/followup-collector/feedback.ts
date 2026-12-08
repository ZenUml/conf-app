// Feedback snapshot, slice 1: a daily deterministic listing of customer-feedback records from three sources into D1.
// No classification, no relevance judgement. JSM and Gmail are metadata only (see README for the stored-field table).

import type { Env } from "./index";
import { gmailAccessToken } from "./gmail";
import {
  type FeedbackItem, type SourceStatusValue, type JsmIssue, type MarketplaceRow, PAGE_CAP, RETENTION_DAYS_STATUS,
  decideStatus, feedbackWindow, gmailDate, gmailItem, jsmItem, marketplaceItem,
} from "./logic";

type Fetch = typeof fetch;
const TIMEOUT_MS = 15_000;
const BATCH = 50;
const clip = (s: string) => s.slice(0, 120);
const basic = (user?: string, secret?: string) => "Basic " + btoa(`${user}:${secret}`);

interface Ctx { env: Env; doFetch: Fetch; from: string; to: string; nowIso: string }
interface SourceResult {
  status: SourceStatusValue; items: FeedbackItem[]; pages: number; complete: boolean; newest: string | null; detail: string | null;
}

const httpFail = async (res: Response) => `HTTP ${res.status} ${clip(await res.text())}`.trim();
const newestOf = (items: FeedbackItem[]) => items.reduce<string | null>((m, i) => (i.occurred_at && (!m || i.occurred_at > m) ? i.occurred_at : m), null);
const getJson = (doFetch: Fetch, url: string, authorization: string) =>
  doFetch(url, { headers: { Authorization: authorization, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });

// Reads pages until `next` returns no cursor or the cap is hit. A failure after page 1 keeps what was read.
async function paginate<T>(
  readPage: (cursor?: string) => Promise<{ error: string } | { rows: T[]; next?: string }>,
): Promise<{ rows: T[]; pages: number; complete: boolean; capHit: boolean; error?: string }> {
  const rows: T[] = [];
  let pages = 0;
  let cursor: string | undefined;
  for (;;) {
    if (pages >= PAGE_CAP) return { rows, pages, complete: false, capHit: true };
    const page = await readPage(cursor).catch((err): { error: string } => ({ error: clip(err instanceof Error ? err.message : String(err)) }));
    if ("error" in page) return { rows, pages, complete: false, capHit: false, error: page.error };
    pages++;
    rows.push(...page.rows);
    if (!page.next) return { rows, pages, complete: true, capHit: false };
    cursor = page.next;
  }
}

function paged<T>(r: Awaited<ReturnType<typeof paginate<T>>>, map: (row: T) => FeedbackItem | Promise<FeedbackItem>, extra: string[] = []) {
  return async (): Promise<SourceResult> => {
    const items = await Promise.all(r.rows.map(map));
    const parts = [...extra];
    if (r.error) parts.push(r.error);
    if (r.capHit) parts.push(`page cap ${PAGE_CAP} reached`);
    return {
      status: decideStatus({ missing: false, firstPageFailed: !!r.error && r.pages === 0, laterFailure: !!r.error && r.pages > 0, capHit: r.capHit, count: items.length }),
      items, pages: r.pages, complete: r.complete, newest: newestOf(items), detail: parts.length ? parts.join("; ") : null,
    };
  };
}

async function marketplaceFeedback({ env, doFetch, from, to }: Ctx): Promise<SourceResult> {
  const url = `https://marketplace.atlassian.com/rest/2/vendors/1215266/reporting/feedback/details/export?accept=json&startDate=${from}&endDate=${to}`;
  const res = await getJson(doFetch, url, basic(env.MARKETPLACE_EMAIL, env.MARKETPLACE_TOKEN));
  if (res.status !== 200) return { status: "failed", items: [], pages: 0, complete: false, newest: null, detail: await httpFail(res) };
  const body = (await res.json()) as MarketplaceRow[];
  const items = await Promise.all((Array.isArray(body) ? body : []).map(marketplaceItem));
  return { status: decideStatus({ missing: false, firstPageFailed: false, laterFailure: false, capHit: false, count: items.length }), items, pages: 1, complete: true, newest: newestOf(items), detail: null };
}

async function jsmZen({ env, doFetch, from }: Ctx): Promise<SourceResult> {
  const jql = `project = ZEN AND updated >= "${from}" ORDER BY updated ASC`;
  const r = await paginate<JsmIssue>(async (cursor) => {
    const qs = new URLSearchParams({ jql, maxResults: "100", fields: "status,created,updated,issuetype" });
    if (cursor) qs.set("nextPageToken", cursor);
    const res = await getJson(doFetch, `https://${env.ATLASSIAN_SITE}/rest/api/3/search/jql?${qs}`, basic(env.JSM_EMAIL, env.JSM_API_TOKEN));
    if (res.status !== 200) return { error: await httpFail(res) };
    const body = (await res.json()) as { issues?: JsmIssue[]; nextPageToken?: string; isLast?: boolean };
    return { rows: body.issues ?? [], next: body.isLast || !body.nextPageToken ? undefined : body.nextPageToken };
  });
  return paged(r, jsmItem)();
}

async function gmailSupport({ env, doFetch, from, to, nowIso }: Ctx): Promise<SourceResult> {
  const token = await gmailAccessToken(env, doFetch, TIMEOUT_MS);
  if (!token.ok) return { status: "failed", items: [], pages: 0, complete: false, newest: null, detail: `HTTP ${token.status} ${clip("token: " + token.body)}`.trim() };
  const q = `after:${gmailDate(from)} before:${gmailDate(to, 1)}`;
  let estimate: number | undefined;
  const r = await paginate<{ id: string; historyId?: string }>(async (cursor) => {
    const qs = new URLSearchParams({ maxResults: "100", includeSpamTrash: "false", q, fields: "threads(id,historyId),nextPageToken,resultSizeEstimate" });
    if (cursor) qs.set("pageToken", cursor);
    const res = await getJson(doFetch, `https://gmail.googleapis.com/gmail/v1/users/me/threads?${qs}`, `Bearer ${token.token}`);
    if (res.status !== 200) return { error: await httpFail(res) };
    const body = (await res.json()) as { threads?: { id: string; historyId?: string }[]; nextPageToken?: string; resultSizeEstimate?: number };
    if (estimate === undefined) estimate = body.resultSizeEstimate;
    return { rows: body.threads ?? [], next: body.nextPageToken };
  });
  const result = await paged(r, (t) => gmailItem(t, nowIso), estimate === undefined ? [] : [`resultSizeEstimate=${estimate} (estimate)`])();
  return { ...result, newest: null };
}

const SOURCES: { name: string; secrets: (keyof Env)[]; read: (c: Ctx) => Promise<SourceResult> }[] = [
  { name: "marketplace_feedback", secrets: ["MARKETPLACE_EMAIL", "MARKETPLACE_TOKEN"], read: marketplaceFeedback },
  { name: "jsm_zen", secrets: ["JSM_EMAIL", "JSM_API_TOKEN"], read: jsmZen },
  { name: "gmail_support", secrets: ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN"], read: gmailSupport },
];

// occurred_at on a rerun: JSM takes the issue's latest `updated`; Gmail moves to this run when the thread's historyId
// changed (a new message or a label change), so a reply on an old thread is findable; Marketplace keeps its date.
async function storeItems(db: D1Database, items: FeedbackItem[], nowIso: string): Promise<void> {
  const sql = `INSERT INTO feedback_item (source, source_id, occurred_at, product, cloud_id, kind, text, meta, first_seen_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (source, source_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, kind = excluded.kind, text = excluded.text, meta = excluded.meta,
      occurred_at = CASE
        WHEN feedback_item.source = 'jsm_zen' THEN excluded.occurred_at
        WHEN feedback_item.source = 'gmail_support' AND feedback_item.meta IS NOT excluded.meta THEN excluded.occurred_at
        ELSE feedback_item.occurred_at END`;
  for (let i = 0; i < items.length; i += BATCH) {
    await db.batch(items.slice(i, i + BATCH).map((it) =>
      db.prepare(sql).bind(it.source, it.source_id, it.occurred_at, it.product, it.cloud_id, it.kind, it.text, it.meta, nowIso, nowIso)));
  }
}

export async function collectFeedback(env: Env, now = new Date(), doFetch: Fetch = fetch) {
  const runId = crypto.randomUUID();
  const nowIso = now.toISOString();
  const { from, to } = feedbackWindow(now);
  const ctx: Ctx = { env, doFetch, from, to, nowIso };
  const summary: Record<string, { status: SourceStatusValue; record_count: number; pages_read: number; complete: boolean }> = {};

  for (const source of SOURCES) {
    let r: SourceResult;
    if (source.secrets.some((n) => typeof env[n] !== "string" || env[n] === "")) {
      r = { status: "missing", items: [], pages: 0, complete: false, newest: null, detail: `missing: ${source.secrets.filter((n) => !env[n]).join(", ")}` };
    } else {
      try {
        r = await source.read(ctx);
        await storeItems(env.DB, r.items, nowIso);
      } catch (err) {
        r = { status: "failed", items: [], pages: 0, complete: false, newest: null, detail: clip(err instanceof Error ? err.message : String(err)) };
      }
    }
    try {
      await env.DB.prepare(`INSERT INTO source_status (run_id, source, window_from, window_to, status, record_count, pages_read, complete, newest_record_at, detail, checked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(runId, source.name, from, to, r.status, r.items.length, r.pages, r.complete ? 1 : 0, r.newest, r.detail, nowIso).run();
    } catch (err) {
      console.error(JSON.stringify({ event: "followup_collector_feedback_status_unwritten", run_id: runId, source: source.name, error: clip(String(err)) }));
    }
    summary[source.name] = { status: r.status, record_count: r.items.length, pages_read: r.pages, complete: r.complete };
  }

  const cutoff = new Date(now.getTime() - RETENTION_DAYS_STATUS * 86_400_000).toISOString();
  await env.DB.prepare("DELETE FROM source_status WHERE checked_at < ?").bind(cutoff).run();
  console.log(JSON.stringify({ event: "followup_collector_feedback_ok", run_id: runId, sources: summary }));
  return { runId, sources: summary };
}
