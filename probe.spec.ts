import { it, vi } from 'vitest';
const { app, user } = vi.hoisted(() => ({ app: vi.fn(), user: vi.fn() }));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestConfluence: user }), asApp: () => ({ requestConfluence: app }) },
  route: (s: any, ...v: any[]) => s.reduce((a: string, x: string, i: number) => a + x + String(v[i] ?? ''), ''),
  routeFromAbsolute: (u: string) => { const x = new URL(u); return x.pathname + x.search; },
}));
import { handler as before } from '../../src/__base_export.js';
import { handler as after } from '../../src/export.js';
const T0 = Date.parse('2026-12-24T00:00:00Z');
const limited = (ra?: string) => ({ ok: false, status: 429, headers: new Headers(ra ? { 'Retry-After': ra } : {}), text: async () => '', json: async () => ({}) });
const st = (s: number) => ({ ok: false, status: s, headers: new Headers(), text: async () => '', json: async () => ({}) });
const ok = (results: any[] = [{ fileId: 'file-1', downloadLink: '/d.png' }]) => ({ ok: true, status: 200, headers: new Headers(), text: async () => '', json: async () => ({ results, _links: { base: 'https://example.atlassian.net/wiki' } }) });
const cases: Record<string, any[]> = {
  '200': [ok()],
  '429 then 200': [limited(), ok()],
  '429 Retry-After: 4, then 200': [limited('4'), ok()],
  '429 Retry-After: HTTP date +6 s, then 200': [limited(new Date(T0 + 6000).toUTCString()), ok()],
  '429 Retry-After: soon, then 200': [limited('soon'), ok()],
  '429 Retry-After: 120': [limited('120')],
  '429 every time': [limited()],
  '401': [st(401)], '403': [st(403)], '404': [st(404)],
  'no attachment': [ok([])],
};
it('probe', async () => {
  process.env.MIXPANEL_TOKEN = 't';
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'info').mockImplementation(() => {}); vi.spyOn(console, 'debug').mockImplementation(() => {});
  const out: string[] = [];
  for (const [name, answers] of Object.entries(cases)) for (const [v, handler] of [['before', before], ['after', after]] as const) {
    vi.useFakeTimers({ now: T0 });
    let n = 0; const at: number[] = []; app.mockReset(); user.mockReset(); user.mockResolvedValue(st(404));
    app.mockImplementation(async (u: any, o: any) => {
      if (o?.headers?.Range) return { ok: true, status: 206, arrayBuffer: async () => new ArrayBuffer(0) };
      if (!u.includes('attachments?filename=') || u.includes('status=trashed')) return u.includes('/properties') ? ok([]) : st(404);
      at.push(Date.now() - T0); return answers[Math.min(n++, answers.length - 1)];
    });
    const f = vi.fn(async (..._a: any[]) => ({ ok: true, status: 200, text: async () => '' })); vi.stubGlobal('fetch', f);
    const p = handler({ exportType: 'pdf', context: { siteUrl: 'https://example.atlassian.net', extension: { content: { id: '1' } } }, extensionPayload: { config: { customContentId: 'c' } } } as any);
    await vi.runAllTimersAsync(); const d: any = await p;
    const events = f.mock.calls.map((c) => JSON.parse(c[1].body)[0]).filter((e: any) => /succeeded|failed/.test(e.event)).map((e: any) => e.event.replace('macro_export_', '') + (e.properties.failure_reason ? ':' + e.properties.failure_reason : ''));
    out.push([name, v, 'list requests at ms ' + JSON.stringify(at), 'all requests ' + (app.mock.calls.length + user.mock.calls.length), d.content[0].type === 'mediaSingle' ? 'IMAGE' : 'TEXT "' + d.content[0].content[0].text + '"', events.join()].join(' | '));
    vi.useRealTimers();
  }
  process.stdout.write('\n' + out.join('\n') + '\n');
});
