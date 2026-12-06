// Gmail refresh-token exchange, shared by the credential probe, the alert email and the feedback snapshot.
import type { SecretName } from "./logic";

type GmailEnv = Partial<Record<SecretName, string>>;
export type TokenResult = { ok: true; token: string } | { ok: false; status: number; body: string };

export async function gmailAccessToken(env: GmailEnv, doFetch: typeof fetch, timeoutMs = 15_000): Promise<TokenResult> {
  const res = await doFetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "refresh_token", client_id: env.GMAIL_CLIENT_ID ?? "", client_secret: env.GMAIL_CLIENT_SECRET ?? "", refresh_token: env.GMAIL_REFRESH_TOKEN ?? "",
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status !== 200) return { ok: false, status: res.status, body: await res.text() };
  const { access_token } = (await res.json()) as { access_token?: string };
  return access_token ? { ok: true, token: access_token } : { ok: false, status: 200, body: "no access_token" };
}
