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

export { SECRET_NAMES } from "./logic";

export type Env = { DB: D1Database; REPORT_TO: string; ATLASSIAN_SITE: string } & Partial<Record<SecretName, string>>;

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

const GRAPHQL = `query($filter: AppInstallationsByAppFilter!) {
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
    return judge(res, (body) => { try { return !JSON.parse(body).errors; } catch { return false; } });
  },
  async marketplace(env, doFetch) {
    const res = await get(doFetch, "https://marketplace.atlassian.com/rest/2/vendors/1215266/reporting/licenses/export?accept=json&addon=my-api", basic(env.MARKETPLACE_EMAIL, env.MARKETPLACE_TOKEN));
    await res.body?.cancel(); // only the status matters; the licence list is never read
    return res.status === 200 ? { ok: true, httpStatus: 200 } : { ok: false, httpStatus: res.status, detail: `HTTP ${res.status}` };
  },
  async jsm(env, doFetch) {
    return judge(await get(doFetch, `https://${env.ATLASSIAN_SITE}/rest/api/3/myself`, basic(env.JSM_EMAIL, env.JSM_API_TOKEN)));
  },
  async mixpanel(env, doFetch) {
    return judge(await get(doFetch, "https://mixpanel.com/api/app/me", basic(env.MIXPANEL_SA_USER, env.MIXPANEL_SA_SECRET)));
  },
  async gmail(env, doFetch) {
    const token = await doFetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token", client_id: env.GMAIL_CLIENT_ID ?? "", client_secret: env.GMAIL_CLIENT_SECRET ?? "", refresh_token: env.GMAIL_REFRESH_TOKEN ?? "",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (token.status !== 200) return judge(token, undefined, "token: ");
    const { access_token } = (await token.json()) as { access_token?: string };
    if (!access_token) return { ok: false, httpStatus: 200, detail: "HTTP 200 token: no access_token" };
    return judge(await get(doFetch, "https://gmail.googleapis.com/gmail/v1/users/me/profile", `Bearer ${access_token}`), undefined, "profile: ");
  },
  async airtable(env, doFetch) {
    return judge(await get(doFetch, "https://api.airtable.com/v0/meta/whoami", `Bearer ${env.AIRTABLE_PAT}`));
  },
};

async function sendAlert(env: Env, doFetch: Fetch, rows: AlertRow[], nowIso: string): Promise<void> {
  const token = await doFetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "refresh_token", client_id: env.GMAIL_CLIENT_ID ?? "", client_secret: env.GMAIL_CLIENT_SECRET ?? "", refresh_token: env.GMAIL_REFRESH_TOKEN ?? "",
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (token.status !== 200) throw new Error(`Gmail token: HTTP ${token.status}`);
  const { access_token } = (await token.json()) as { access_token: string };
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
  return { runId, counts, alerted: alerting.map((r) => r.name) };
}

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(run(env));
  },
} satisfies ExportedHandler<Env>;
