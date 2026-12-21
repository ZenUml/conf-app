import { test, expect, type BrowserContext, type Frame, type Page } from '@playwright/test';
import { gunzipSync } from 'node:zlib';

const surfaces = ['editor', 'fullscreen', 'insert_hint', 'welcome'] as const;
type Surface = typeof surfaces[number];
type FrameName = Surface | 'banner';

const title = 'FRAME_DOCUMENT_TITLE_PROBE';
const ogTitle = 'FRAME_OPEN_GRAPH_TITLE_PROBE';
const body = 'FRAME_BODY_TEXT_PROBE';
const diagram = 'DIAGRAM_SOURCE_PROBE';
const imagePath = '/DIAGRAM_IMAGE_URL_PROBE.svg';
const imageAlt = 'DIAGRAM_IMAGE_ALT_PROBE';
const parentPath = '/wiki/spaces/SPACE_PROBE/pages/123/PAGE_TITLE_PROBE';
const query = 'FRAME_QUERY_PROBE';
const account = 'QXSYNTHETIC-ACCOUNT';
const hash = '88d8f944c6c4e51a3092b6a855d877572c5f1a07103fdbc00dea2c1c4f625be0';
const legacySession = 'legacy-cross-frame-session';
const legacyLink = 'https://example.invalid/legacy-cross-frame-session';

interface ClarityPacket {
  e: [version: string, sequence: number, start: number, duration: number,
    projectId: string, userId: string, sessionId: string, ...rest: unknown[]];
  a: unknown[][];
  p?: unknown[][];
}

interface ProbeEvent {
  replay_probe?: string;
  clarity_replay_outcome?: string;
  clarity_session_id?: string;
  clarity_replay_url?: string;
}

async function startFixture(
  context: BrowserContext,
  page: Page,
  base: string,
  names: FrameName[],
  legacy = false,
) {
  const parent = new URL(base);
  parent.hostname = 'localhost';
  parent.pathname = parentPath;
  const packets = new Map<string, ClarityPacket[]>();
  const events = new Map<string, ProbeEvent>();
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.href === parent.href) {
      return route.fulfill({
        contentType: 'text/html',
        headers: { 'referrer-policy': 'unsafe-url' },
        body: names.map(name =>
          `<iframe name="${name}" src="${base}/replay-frame/${name}?probe=${query}" width="450" height="110"></iframe>`,
        ).join(''),
      });
    }
    if (url.origin === base && url.pathname.startsWith('/replay-frame/')) {
      const name = url.pathname.split('/').at(-1) as FrameName;
      const explicit = name === 'insert_hint';
      const forgeContext = {
        cloudId: 'fixture-cloud', accountId: account,
        siteUrl: 'https://synthetic-tenant.atlassian.net', environmentType: 'PRODUCTION',
        extension: {
          modal: name === 'welcome'
            ? { macroMode: 'lite-welcome', displayKey: 'fixture', returnPath: parentPath, galleryPath: '/wiki/apps/gallery' }
            : { macroMode: name },
        },
        // Disable Mixpanel's own replay independently of the Clarity surface.
        moduleKey: 'zenuml-page-banner',
      };
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><title>${title}</title><meta property="og:title" content="${ogTitle}">
        <div id="app"></div><main><p>${body}</p><p>${diagram}</p><img src="${imagePath}" alt="${imageAlt}"></main>
        <script type="module">
          import globals from '/src/model/globals/forgeGlobal.ts';
          import { startClarityReplayFor, trackBeforeCommit } from '/src/utils/analytics/trackAnalyticsEvent.ts';
          globals.isLite = true;
          globals.forgeContext = ${JSON.stringify(forgeContext)};
          globals.zenumlRemoteBaseUrl = 'https://flags.example.invalid';
          window.sendReplayProbe = probe => trackBeforeCommit('insert_hint_tab_changed', {
            feature_area: 'insert_hint', surface: 'page_banner', replay_probe: probe,
          });
          if (${legacy} && ${JSON.stringify(name)} === 'banner') {
            localStorage.setItem('mp_clarity-browser-fixture_mixpanel', JSON.stringify({
              clarity_replay_outcome: 'started', clarity_session_id: ${JSON.stringify(legacySession)},
              clarity_replay_url: ${JSON.stringify(legacyLink)},
            }));
          }
          if (${explicit}) startClarityReplayFor(${JSON.stringify(name)});
          if (${name === 'welcome'}) {
            const { mountWelcome } = await import('/src/features/liteWelcome/modalEntry.ts');
            await mountWelcome();
          }
          void window.sendReplayProbe('initial-' + ${JSON.stringify(name)});
        </script>`,
      });
    }
    if (url.origin === base && url.pathname === imagePath) {
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><text>SVG_TEXT_PROBE</text></svg>',
      });
    }
    if (url.origin === base) return route.continue();

    const headers = {
      'access-control-allow-origin': base,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
    if (url.origin === 'https://flags.example.invalid' && url.pathname === '/feature-flags') {
      return route.fulfill({ headers, json: { CLARITY_OPT_OUT: false } });
    }
    if (url.origin === 'https://stats.zenuml.com') {
      if (url.pathname === '/clarity/allow') return route.fulfill({ headers, json: { allow: true } });
      if (url.pathname === '/clarity/collect' && request.method() === 'POST') {
        const bytes = request.postDataBuffer()!;
        const content = bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes) : bytes;
        const name = request.frame().name();
        const captured = packets.get(name) ?? [];
        captured.push(JSON.parse(content.toString()));
        packets.set(name, captured);
        return route.fulfill({ headers, body: '' });
      }
    }
    if (/mixpanel|mxpnl/.test(url.hostname)) {
      const data = new URLSearchParams(request.postData() ?? url.search).get('data');
      if (data) {
        const decoded = JSON.parse(/^[\[{]/.test(data) ? data : Buffer.from(data, 'base64').toString());
        for (const { properties } of [decoded].flat()) {
          if (properties?.replay_probe) events.set(properties.replay_probe, properties);
        }
      }
      return route.fulfill({ headers, body: '1' });
    }
    return route.abort();
  });

  await page.goto(parent.href);
  const frames = new Map<FrameName, Frame>();
  for (const name of names) {
    const frame = page.frame({ name })!;
    await frame.waitForFunction(() => 'sendReplayProbe' in window);
    frames.set(name, frame);
  }
  async function probe(name: FrameName, key: string) {
    await frames.get(name)!.evaluate((label) =>
      (window as unknown as { sendReplayProbe(key: string): Promise<void> }).sendReplayProbe(label), key);
    await expect.poll(() => events.has(key), { timeout: 5000 }).toBe(true);
    return events.get(key)!;
  }
  return { parent: parent.href, frames, packets, events, probe };
}

for (const surface of surfaces) {
  test(`${surface} omits page metadata, account hints and masked content from real Clarity POSTs`, async ({ context, page, baseURL }) => {
    const fixture = await startFixture(context, page, baseURL!, [surface]);
    const frame = fixture.frames.get(surface)!;
    // Positive controls: the browser exposes real title, iframe URL and the full referrer.
    const probes = await frame.evaluate(() => ({
      href: location.href, referrer: document.referrer, title: document.title,
      body: document.querySelector('main')?.textContent,
      imageSrc: document.querySelector('img')?.getAttribute('src'),
    }));
    expect(probes).toMatchObject({
      href: `${baseURL}/replay-frame/${surface}?probe=${query}`, referrer: fixture.parent,
      title, body: body + diagram, imageSrc: imagePath,
    });
    await expect.poll(() => {
      const packets = fixture.packets.get(surface) ?? [];
      return packets.some(packet => packet.p?.length) && JSON.stringify(packets).includes(hash);
    }, { timeout: 12000 }).toBe(true);

    const payload = JSON.stringify(fixture.packets.get(surface));
    expect(payload).toContain(`"surface",["${surface}"]`);
    expect(payload).toContain('"IMG"');
    expect(payload).toContain('"src="');
    expect(await context.cookies()).toEqual([]);
    for (const value of [body, diagram, imagePath, imageAlt, 'SVG_TEXT_PROBE', account]) {
      expect(payload).not.toContain(value);
    }
    const metadata = [
      title, ogTitle, query, fixture.parent, new URL(fixture.parent).origin,
      `${baseURL}/replay-frame/${surface}`, 'userHint', 'QX*********-*******',
    ];
    expect(metadata.filter(value => payload.includes(value))).toEqual([]);
  });
}

const pairs = [
  ['editor', 'banner'], ['editor', 'fullscreen'], ['editor', 'insert_hint'],
  ['welcome', 'banner'], ['welcome', 'editor'],
] as const;

for (const [first, second] of pairs) {
  test(`${first} and ${second} events use only replay metadata from their own iframe`, async ({ context, page, baseURL }) => {
    const fixture = await startFixture(context, page, baseURL!, [first, second]);
    await expect.poll(() => fixture.events.has('initial-' + second)).toBe(true);
    await expect.poll(() => fixture.packets.has(first)).toBe(true);
    const firstPacket = fixture.packets.get(first)![0];
    const ids = (packet: ClarityPacket) => ({
      clarity_replay_outcome: 'started',
      clarity_session_id: packet.e[6],
      clarity_replay_url: `https://clarity.microsoft.com/player/${packet.e[4]}/${packet.e[5]}/${packet.e[6]}/`,
    });
    expect(await fixture.probe(first, 'first-probe')).toMatchObject(ids(firstPacket));
    if (second === 'banner') {
      const banner = await fixture.probe(second, 'banner-probe');
      expect(fixture.packets.has(second)).toBe(false);
      expect([banner.clarity_replay_outcome, banner.clarity_session_id, banner.clarity_replay_url]).toEqual([
        'skipped_surface', undefined, undefined,
      ]);
    } else {
      await expect.poll(() => fixture.packets.has(second)).toBe(true);
      const secondPacket = fixture.packets.get(second)![0];
      expect(secondPacket.e[6]).not.toBe(firstPacket.e[6]);
      expect(await fixture.probe(second, 'second-probe')).toMatchObject(ids(secondPacket));
      expect(await fixture.probe(first, 'first-again')).toMatchObject(ids(firstPacket));
    }
  });
}

test('first event removes replay fields saved by an older build', async ({ context, page, baseURL }) => {
  const fixture = await startFixture(context, page, baseURL!, ['banner'], true);
  await expect.poll(() => fixture.events.has('initial-banner')).toBe(true);
  const first = fixture.events.get('initial-banner')!;
  expect(first.clarity_session_id).toBeUndefined();
  expect(first.clarity_replay_url).toBeUndefined();
  expect(first.clarity_replay_outcome).not.toBe('started');
});
