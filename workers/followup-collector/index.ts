// conf-followup-collector, step 1: an hourly credential self-check.
// Probes each credential in credentials.manifest.json, records its health in this Worker's own D1, and emails
// REPORT_TO through Gmail when one breaks. No tenant or customer data. No HTTP route.
//
// Secrets are set by a human in the Cloudflare dashboard (see README.md). The Worker deploys from CI.

import manifestJson from "./credentials.manifest.json";
import {
  type AlertRow, type ManifestEntry, type ProbeResult, type SecretName, type Status,
  alertEmail, evaluate, mime, missingSecrets, shouldAlert,
} from "./logic";

import { collectFeedback } from "./feedback";
import { gmailAccessToken } from "./gmail";

export { SECRET_NAMES } from "./logic";

// RUN_TOKEN guards POST /run. CI derives it at deploy time; see ci/sync-secrets.mjs.
// DEPLOY_NONCE names the CI deploy whose secret sync made this version; POST /run?job=ping reports it.
export type Env = { DB: D1Database; REPORT_TO: string; ATLASSIAN_SITE: string; RUN_TOKEN?: string; DEPLOY_NONCE?: string } & Partial<Record<SecretName, string>>;

type Fetch = typeof fetch;
type Probe = (env: Env, doFetch: Fetch) => Promise<ProbeResult>;

const MANIFEST = manifestJson as ManifestEntry[];
const FROM = "Peng Xiao <support@zenuml.com>";
const FORGE_APP_ARI = "ari:cloud:ecosystem::app/8ad26115-211f-4216-971b-0540f606303d";
const RETENTION_DAYS = 90;
const TIMEOUT_MS = 15_000;

const basic = (user?: string, secret?: string) => "Basic " + btoa(`${user}:${secret}`);
const clip = (s: string) => s.slice(0, 120);

// Success keeps only the status. Failure keeps the status and at most 120 characters of the body.
async function judge(res: Response, okWhen: (body: string) => boolean = () => true, prefix = ""): Promise<ProbeResult> {
  if (res.status !== 200) return { ok: false, httpStatus: res.status, detail: `HTTP ${res.status} ${clip(prefix + (await res.text()))}`.trim() };
  const body = await res.text();
  if (okWhen(body)) return { ok: true, httpStatus: 200 };
  return { ok: false, httpStatus: 200, detail: `HTTP 200 ${clip(prefix + body)}` };
}

const get = (doFetch: Fetch, url: string, authorization: string) =>
  doFetch(url, { headers: { Authorization: authorization, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });

// Named operation: Atlassian answers an unnamed one with a warning in `errors` beside the data.
const GRAPHQL = `query CollectorProbe($filter: AppInstallationsByAppFilter!) {
  ecosystem { appInstallationsByApp(filter: $filter, first: 1) { nodes { id } } }
}`;

export const PROBES: Record<string, Probe> = {
  async atlassian_forge(env, doFetch) {
    const res = await doFetch("https://api.atlassian.com/graphql", {
      method: "POST",
      headers: { Authorization: basic(env.FORGE_EMAIL, env.FORGE_API_TOKEN), "Content-Type": "application/json" },
      body: JSON.stringify({ query: GRAPHQL, variables: { filter: { apps: { ids: [FORGE_APP_ARI] }, appEnvironments: { types: ["PRODUCTION"] } } } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The data decides, not `errors`: a warning can come with a full answer.
    return judge(res, (body) => { try { return Array.isArray(JSON.parse(body).data?.ecosystem?.appInstallationsByApp?.nodes); } catch { return false; } });
  },
  async marketplace(env, doFetch) {
    const res = await get(doFetch, "https://marketplace.atlassian.com/rest/2/vendors/1215266/reporting/licenses/export?accept=json&addon=my-api", basic(env.MARKETPLACE_EMAIL, env.MARKETPLACE_TOKEN));
    await res.body?.cancel(); // only the status matters; the licence list is never read
    return res.status === 200 ? { ok: true, httpStatus: 200 } : { ok: false, httpStatus: res.status, detail: `HTTP ${res.status}` };
  },
  async jsm(env, doFetch) {
    // The queue search itself, not /myself: a customer-level account passes /myself but gets a login page here.
    const qs = new URLSearchParams({ jql: "project = ZEN ORDER BY updated DESC", maxResults: "1", fields: "status" });
    const res = await get(doFetch, `https://${env.ATLASSIAN_SITE}/rest/api/3/search/jql?${qs}`, basic(env.JSM_EMAIL, env.JSM_API_TOKEN));
    return judge(res, (body) => { try { return Array.isArray(JSON.parse(body).issues); } catch { return false; } });
  },
  async mixpanel(env, doFetch) {
    return judge(await get(doFetch, "https://mixpanel.com/api/app/me", basic(env.MIXPANEL_SA_USER, env.MIXPANEL_SA_SECRET)));
  },
  async gmail(env, doFetch) {
    const token = await gmailAccessToken(env, doFetch, TIMEOUT_MS);
    if (!token.ok) return { ok: false, httpStatus: token.status, detail: `HTTP ${token.status} ${clip("token: " + token.body)}`.trim() };
    const access_token = token.token;
    return judge(await get(doFetch, "https://gmail.googleapis.com/gmail/v1/users/me/profile", `Bearer ${access_token}`), undefined, "profile: ");
  },
  async airtable(env, doFetch) {
    return judge(await get(doFetch, "https://api.airtable.com/v0/meta/whoami", `Bearer ${env.AIRTABLE_PAT}`));
  },
};

async function sendAlert(env: Env, doFetch: Fetch, rows: AlertRow[], nowIso: string): Promise<void> {
  const token = await gmailAccessToken(env, doFetch, TIMEOUT_MS);
  if (!token.ok) throw new Error(`Gmail token: HTTP ${token.status}`);
  const access_token = token.token;
  const { subject, text } = alertEmail(rows, nowIso);
  const res = await doFetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: mime(FROM, env.REPORT_TO, subject, text) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status !== 200) throw new Error(`Gmail send: HTTP ${res.status}`);
}

export async function run(env: Env, now = new Date(), doFetch: Fetch = fetch) {
  const runId = crypto.randomUUID();
  const nowIso = now.toISOString();
  const today = nowIso.slice(0, 10);
  const hourUtc = now.getUTCHours();
  await env.DB.prepare("INSERT INTO collector_run (run_id, started_at) VALUES (?, ?)").bind(runId, nowIso).run();

  const counts: Record<string, number> = { ok: 0, missing: 0, failed: 0, expiring: 0 };
  const statuses = new Map<string, Status>();
  const alerting: AlertRow[] = [];
  const rows: Pick<AlertRow, "name" | "status" | "http_status" | "detail">[] = [];
  let allRan = true;

  for (const entry of MANIFEST) {
    try {
      let probe: ProbeResult | undefined;
      if (entry.probe !== "none" && !missingSecrets(entry, env).length) {
        try {
          probe = await PROBES[entry.probe](env, doFetch);
        } catch (err) {
          probe = { ok: false, detail: clip(err instanceof Error ? err.message : String(err)) };
        }
      }
      const verdict = evaluate(entry, env, probe, today);
      const previous = (await env.DB.prepare("SELECT status FROM credential_health WHERE name = ? ORDER BY checked_at DESC LIMIT 1")
        .bind(entry.name).first<{ status: Status }>())?.status;
      const row: AlertRow = {
        name: entry.name, status: verdict.status, http_status: probe?.httpStatus ?? null,
        detail: verdict.detail ?? null, expires_on: entry.expires_on, rotate_at: entry.rotate_at,
      };
      await env.DB.prepare("INSERT INTO credential_health (run_id, name, checked_at, status, http_status, detail, expires_on) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(runId, row.name, nowIso, row.status, row.http_status, row.detail, row.expires_on).run();
      statuses.set(entry.name, verdict.status);
      rows.push({ name: row.name, status: row.status, http_status: row.http_status, detail: row.detail });
      counts[verdict.status]++;
      if (shouldAlert(verdict.status, previous, hourUtc)) alerting.push(row);
    } catch (err) {
      allRan = false;
      console.error(JSON.stringify({ event: "followup_collector_entry_error", run_id: runId, name: entry.name, error: clip(String(err)) }));
    }
  }

  if (alerting.length) {
    const gmail = statuses.get("gmail");
    if (gmail === "ok" || gmail === "expiring") {
      try {
        await sendAlert(env, doFetch, alerting, nowIso);
        for (const r of alerting) {
          await env.DB.prepare("UPDATE credential_health SET alerted = 1 WHERE run_id = ? AND name = ?").bind(runId, r.name).run();
        }
      } catch (err) {
        console.error(JSON.stringify({ event: "followup_collector_alert_unsent", run_id: runId, reason: clip(String(err)), names: alerting.map((r) => r.name) }));
      }
    } else {
      console.error(JSON.stringify({ event: "followup_collector_alert_unsent", run_id: runId, reason: `gmail ${gmail ?? "not checked"}`, names: alerting.map((r) => r.name) }));
    }
  }

  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86_400_000).toISOString();
  await env.DB.prepare("DELETE FROM credential_health WHERE checked_at < ?").bind(cutoff).run();
  await env.DB.prepare("DELETE FROM collector_run WHERE started_at < ?").bind(cutoff).run();
  await env.DB.prepare("UPDATE collector_run SET finished_at = ?, ok = ?, summary = ? WHERE run_id = ?")
    .bind(new Date().toISOString(), allRan ? 1 : 0, JSON.stringify(counts), runId).run();

  console.log(JSON.stringify({ event: "followup_collector_run_ok", run_id: runId, counts }));
  return { runId, counts, alerted: alerting.map((r) => r.name), rows };
}

export const HOURLY_CRON = "0 * * * *";
export const DAILY_FEEDBACK_CRON = "15 22 * * *";

async function sameToken(given: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(given)), crypto.subtle.digest("SHA-256", enc.encode(expected))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// Force a run now: POST /run?job=credentials|feedback (or ping) with the run token. Same code path as the cron.
export async function handleRun(request: Request, env: Env, doFetch: Fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "POST" || url.pathname !== "/run") return new Response("Not found", { status: 404 });
  const given = (request.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  if (!env.RUN_TOKEN || !given || !(await sameToken(given, env.RUN_TOKEN))) return new Response("Unauthorized", { status: 401 });
  const job = url.searchParams.get("job");
  // Cheap check for CI: which deploy does the answering version hold? Runs nothing.
  if (job === "ping") return Response.json({ job, deployNonce: env.DEPLOY_NONCE ?? null });
  if (job === "credentials") return Response.json({ job, ...(await run(env, new Date(), doFetch)) });
  if (job === "feedback") return Response.json({ job, ...(await collectFeedback(env, new Date(), doFetch)) });
  return Response.json({ error: "job must be credentials or feedback" }, { status: 400 });
}

export default {
  fetch: (request: Request, env: Env) => handleRun(request, env),
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (event.cron === HOURLY_CRON) ctx.waitUntil(run(env));
    else if (event.cron === DAILY_FEEDBACK_CRON) ctx.waitUntil(collectFeedback(env));
    else console.log(JSON.stringify({ event: "followup_collector_unknown_cron", cron: event.cron }));
  },
} satisfies ExportedHandler<Env>;
