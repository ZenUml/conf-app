import { test, expect, type Browser, type BrowserContext, type Frame, type Page } from '@playwright/test';
import { decode } from 'clarity-decode';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';

const surfaces = ['editor', 'fullscreen', 'insert_hint', 'welcome'] as const;
type Surface = typeof surfaces[number];
type FrameName = Surface | 'banner';

const title = 'FRAME_DOCUMENT_TITLE_PROBE';
const ogTitle = 'FRAME_OPEN_GRAPH_TITLE_PROBE';
const body = 'FRAME_BODY_TEXT_PROBE';
const diagram = 'DIAGRAM_SOURCE_PROBE';
const imagePath = '/DIAGRAM_IMAGE_URL_PROBE.svg';
const parentImagePath = '/PARENT_RESOURCE_PROBE.svg';
const nestedPath = '/NESTED_WINDOW_PROBE.html';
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
  { legacy = false, collectorReply = '', retryFirst = false, welcomeStyle = '', waitForGeo, closeRegistration = 'ok' }: {
    legacy?: boolean; collectorReply?: string; retryFirst?: boolean; welcomeStyle?: string; waitForGeo?: Promise<void>;
    closeRegistration?: 'ok' | 'reject' | 'pending';
  } = {},
) {
  const parent = new URL(base);
  parent.hostname = 'parent-probe.localhost';
  parent.pathname = parentPath;
  const packets = new Map<string, ClarityPacket[]>();
  const events = new Map<string, ProbeEvent>();
  const welcomeEvents: string[] = [];
  const welcomeRequests: string[] = [];
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.href === parent.href) {
      return route.fulfill({
        contentType: 'text/html',
        headers: { 'referrer-policy': 'unsafe-url' },
        body: names.map(name =>
          `<iframe name="${name}" style="${name === 'welcome' ? welcomeStyle : ''}" src="${base}/replay-frame/${name}?probe=${query}" width="450" height="110"></iframe>`,
        ).join(''),
      });
    }
    if (url.origin === base && url.pathname.startsWith('/replay-frame/')) {
      const name = url.pathname.split('/').at(-1) as FrameName;
      const explicit = name === 'insert_hint';
      const forgeContext = {
        cloudId: 'fixture-cloud', accountId: account,
        siteUrl: 'https://example-tenant.atlassian.net', environmentType: 'PRODUCTION',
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
        <style>main { color: rgb(17, 34, 51); }</style>
        <div id="app"></div><main><p>${body}</p><p>${diagram}</p><img src="${imagePath}" alt="${imageAlt}">
        <svg width="12" height="12"><circle cx="6" cy="6" r="5"/></svg>
        <iframe src="${nestedPath}"></iframe></main>
        <button id="script-error" onclick="throw new Error('DIAGNOSTIC_PROBE')">Throw test error</button>
        <script>addEventListener('error', e => {
          if (e.message.includes('DIAGNOSTIC_PROBE')) window.errorProbe = { source: e.filename, stack: e.error.stack };
        });</script>
        <script type="module">
          import { view } from '/src/stubs/forge-bridge.ts';
          import globals from '/src/model/globals/forgeGlobal.ts';
          import { startClarityReplayFor, trackBeforeCommit } from '/src/utils/analytics/trackAnalyticsEvent.ts';
          view.onClose = async handler => {
            window.triggerHostClose = handler;
            const status = ${JSON.stringify(closeRegistration)};
            if (status === 'reject') throw new Error('Fixture rejects close registration');
            if (status === 'pending') await new Promise(resolve => { window.releaseCloseRegistration = resolve; });
          };
          view.close = async payload => { window.requestedClose = payload; };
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
    if (url.origin === base && url.pathname === nestedPath) {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><p>Nested fixture</p>' });
    }
    if (url.origin === base && url.pathname === '/sdk-module-probe.js') {
      return route.fulfill({ contentType: 'text/javascript', body: 'window.loadedProbeModule = true;' });
    }
    if ((url.origin === base && url.pathname === imagePath)
      || (url.origin === parent.origin && url.pathname === parentImagePath)) {
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><text>SVG_TEXT_PROBE</text></svg>',
      });
    }
    const fromWelcome = () => { try { return request.frame().name() === 'welcome'; } catch { return false; } };
    if (url.origin === base) {
      if (/\/clarity(?:-js|\.module)/.test(url.pathname) && fromWelcome()) welcomeRequests.push('SDK');
      return route.continue();
    }

    const headers = {
      'access-control-allow-origin': base,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
    if (url.origin === 'https://flags.example.invalid' && url.pathname === '/feature-flags') {
      if (fromWelcome()) welcomeRequests.push('opt-out');
      return route.fulfill({ headers, json: { CLARITY_OPT_OUT: false } });
    }
    if (url.origin === 'https://stats.zenuml.com') {
      if (url.pathname === '/clarity/allow') {
        if (fromWelcome()) {
          welcomeRequests.push('geo');
          await waitForGeo;
        }
        return route.fulfill({ headers, json: { allow: true } });
      }
      if (url.pathname === '/clarity/collect' && request.method() === 'POST') {
        const bytes = request.postDataBuffer()!;
        const content = bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes) : bytes;
        const name = request.frame().name();
        if (name === 'welcome') welcomeRequests.push('POST');
        const captured = packets.get(name) ?? [];
        captured.push(JSON.parse(content.toString()));
        packets.set(name, captured);
        if (retryFirst && captured.length === 1) {
          return route.fulfill({ headers, status: 503, body: '' });
        }
        const reply = captured.length === (retryFirst ? 2 : 1) ? collectorReply : '';
        return route.fulfill({ headers, body: reply });
      }
    }
    if (/mixpanel|mxpnl/.test(url.hostname)) {
      const data = new URLSearchParams(request.postData() ?? url.search).get('data');
      if (data) {
        const decoded = JSON.parse(/^[\[{]/.test(data) ? data : Buffer.from(data, 'base64').toString());
        for (const { event, properties } of [decoded].flat()) {
          if (fromWelcome() && event?.startsWith('welcome_')) welcomeEvents.push(event);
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
  return { parent: parent.href, parentImage: parent.origin + parentImagePath, frames, packets, events, probe, welcomeEvents, welcomeRequests };
}

function assertCleanPackets(packets: ClarityPacket[], windowUrl: string, referrer: string) {
  const payload = JSON.stringify(packets);
  const frame = new URL(windowUrl);
  const parent = new URL(referrer);
  const probes = [
    windowUrl, frame.origin + frame.pathname, title, ogTitle, query, referrer,
    parent.origin, parent.host, parent.hostname, parentImagePath,
    'userHint', 'userType', 'QX*********-*******', account,
    body, diagram, imagePath, imageAlt, nestedPath, 'SVG_TEXT_PROBE',
  ];
  expect(probes.filter(value => payload.includes(value))).toEqual([]);
}

function observedTypes(packets: ClarityPacket[]) {
  return [...new Set(packets.flatMap(packet =>
    [...packet.a, ...(packet.p ?? [])].map(event => Number(event[1])),
  ))].sort((a, b) => a - b);
}

async function expectPlayable(browser: Browser, packets: ClarityPacket[]) {
  const resolve = createRequire(__filename).resolve;
  const visualizer = readFileSync(resolve('clarity-visualize/build/clarity.visualize.module.js'));
  const playback = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await playback.route('**/*', route => {
      const pathname = route.request().url();
      if (pathname === 'http://playback.localhost/view') {
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><iframe width="550" height="300"></iframe>' });
      }
      if (pathname === 'http://playback.localhost/visualize.js') {
        return route.fulfill({ contentType: 'text/javascript', body: visualizer });
      }
      return route.abort();
    });
    const page = await playback.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://playback.localhost/view');
    const decoded = packets.map(packet => decode(JSON.stringify(packet)));
    const replay = await page.evaluate(async data => {
      const { Visualizer } = await import('/visualize.js');
      const player = new Visualizer();
      const target = document.querySelector('iframe')!.contentWindow!;
      const recording = player.merge(data);
      const errors: string[] = [];
      await player.setup(target, {
        version: recording.envelope.version, dom: recording.dom, pointer: false, canvas: false,
        logerror: (error: unknown) => errors.push(String(error)),
      });
      player.render(recording.events);
      const main = target.document.querySelector('main');
      return {
        errors, color: main && target.getComputedStyle(main).color,
        width: main?.getBoundingClientRect().width,
        hasDiagram: Boolean(main?.querySelector('svg')),
        hasImageBox: Boolean(main?.querySelector('img')),
        hasNestedFrame: Boolean(main?.querySelector('iframe')),
        maskedText: main?.querySelector('p')?.textContent?.trim(),
      };
    }, decoded);
    expect(errors).toEqual([]);
    expect(replay).toMatchObject({
      errors: [], color: 'rgb(17, 34, 51)', hasDiagram: true, hasImageBox: true, hasNestedFrame: true,
    });
    expect(replay.maskedText).toMatch(/^[•\s]+$/u);
    expect(replay.width).toBeGreaterThan(0);
  } finally {
    await playback.close();
  }
}

test('scans complete SDK packets from browser interactions, timers, retries and final upload', async ({ context, page, baseURL }, testInfo) => {
  await page.clock.install();
  const fixture = await startFixture(context, page, baseURL!, ['editor'], { retryFirst: true });
  const frame = fixture.frames.get('editor')!;
  await expect.poll(() => fixture.packets.get('editor')?.length, { timeout: 12000 }).toBeGreaterThan(1);
  const windowUrl = frame.url();

  await frame.evaluate(() => {
    const main = document.querySelector('main')!;
    main.insertAdjacentHTML('afterbegin',
      '<section data-clarity-region="probe-region"><form><input type="text"><p>Selection fixture</p></form></section>');
    customElements.define('probe-element', class extends HTMLElement {});
    main.append(document.createElement('probe-element'));
    main.animate([{ opacity: 1 }, { opacity: 0.9 }], 200).pause();
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('main { min-height: 300px }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    // The SDK observes both adoption and later rule updates.
    window.requestAnimationFrame(() => sheet.insertRule('main { padding: 1px }'));
  });
  const input = frame.locator('input');
  await input.fill(diagram);
  await input.dispatchEvent('change');
  await frame.locator('form').dispatchEvent('submit');
  const text = frame.getByText('Selection fixture');
  await text.dblclick();
  await frame.evaluate(() => {
    const paragraph = document.querySelector('form p')!;
    window.getSelection()!.selectAllChildren(paragraph);
    document.dispatchEvent(new Event('selectionchange'));
    paragraph.dispatchEvent(new ClipboardEvent('copy', { bubbles: true }));
    paragraph.dispatchEvent(new WheelEvent('wheel', { bubbles: true, clientX: 10, clientY: 10, deltaY: 20 }));
    const touch = new Touch({ identifier: 1, target: paragraph, clientX: 10, clientY: 10 });
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      paragraph.dispatchEvent(new TouchEvent(type, { bubbles: true, changedTouches: [touch] }));
    }
    dispatchEvent(new FocusEvent('blur'));
    dispatchEvent(new FocusEvent('focus'));
    scrollTo(0, 160);
  });
  await page.locator('iframe').evaluate(node => node.setAttribute('width', '440'));
  await page.clock.runFor(2500);
  await frame.getByText('Selection fixture').click();
  await page.clock.runFor(3000);
  await page.clock.fastForward(61_500);
  await expect.poll(() => fixture.packets.get('editor')?.flatMap(packet => packet.a.map(event => event[1])))
    .toContain(25);
  await frame.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await expect.poll(() => fixture.packets.get('editor')?.some(packet => packet.e[9] === 1)).toBe(true);
  const packets = fixture.packets.get('editor')!;
  const types = observedTypes(packets);
  await testInfo.attach('observed-clarity-events', { body: JSON.stringify(types), contentType: 'application/json' });
  assertCleanPackets(packets, windowUrl, fixture.parent);
  const expected = [
    0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22,
    25, 26, 27, 28, 29, 34, 36, 38, 39, 42, 44, 45, 46, 47, 50, 51,
  ];
  expect(expected.filter(type => !types.includes(type))).toEqual([]);
});

test('scans SDK custom events and diagnostic logs without exporting runtime error text', async ({ context, page, baseURL }, testInfo) => {
  const fixture = await startFixture(context, page, baseURL!, ['editor']);
  const frame = fixture.frames.get('editor')!;
  await expect.poll(() => fixture.packets.has('editor')).toBe(true);
  await frame.evaluate(async () => {
    const { clarity } = await import('/tests/e2e-tests/clarity-replay/sdk-controls.ts');
    clarity.event('fixture', 'custom-event-probe');
    const style = document.createElement('style');
    style.id = 'style-diagnostic-probe';
    document.head.append(style);
    // Exercise the SDK task logger. The raw Error would carry both a sensitive
    // name and a message/stack with the current URL.
    Object.defineProperty(style.sheet!, 'cssRules', {
      get() {
        const error = new Error(location.href);
        error.name = document.title;
        throw error;
      },
    });
  });
  await expect.poll(() => observedTypes(fixture.packets.get('editor')!)).toEqual(expect.arrayContaining([24, 33]));
  const packets = fixture.packets.get('editor')!;
  expect(JSON.stringify(packets)).toContain('custom-event-probe');
  assertCleanPackets(packets, frame.url(), fixture.parent);
  await testInfo.attach('observed-clarity-events', { body: JSON.stringify(observedTypes(packets)), contentType: 'application/json' });
});

test('scans the final packet when the collector ends a session', async ({ context, page, baseURL }, testInfo) => {
  const fixture = await startFixture(context, page, baseURL!, ['editor'], { collectorReply: 'END' });
  await expect.poll(() => observedTypes(fixture.packets.get('editor') ?? [])).toContain(35);
  const packets = fixture.packets.get('editor')!;
  expect(packets.some(packet => packet.e[9] === 1)).toBe(true);
  assertCleanPackets(packets, fixture.frames.get('editor')!.url(), fixture.parent);
  await testInfo.attach('observed-clarity-events', { body: JSON.stringify(observedTypes(packets)), contentType: 'application/json' });
});

test('scans optional upgrade, checksum and pointer diagnostics in an isolated SDK session', async ({ context, page, baseURL }, testInfo) => {
  const fixture = await startFixture(context, page, baseURL!, ['editor']);
  const frame = fixture.frames.get('editor')!;
  await expect.poll(() => fixture.packets.has('editor')).toBe(true);
  await frame.evaluate(async () => {
    const { clarity } = await import('/tests/e2e-tests/clarity-replay/sdk-controls.ts');
    clarity.stop();
    clarity.start({
      projectId: 'fixture-only', upload: 'https://stats.zenuml.com/clarity/collect',
      track: false, content: false, lean: true, diagnostics: true,
      checksum: [[1, 'main p']],
    });
    clarity.upgrade('synthetic-upgrade');
  });
  await expect.poll(() => observedTypes(fixture.packets.get('editor')!)).toEqual(expect.arrayContaining([3, 41]));
  await frame.locator('main p').first().click();
  await expect.poll(() => observedTypes(fixture.packets.get('editor')!)).toContain(53);
  const packets = fixture.packets.get('editor')!;
  assertCleanPackets(packets, frame.url(), fixture.parent);
  await testInfo.attach('observed-clarity-events', { body: JSON.stringify(observedTypes(packets)), contentType: 'application/json' });
});

for (const surface of surfaces) {
  test(`${surface} keeps the recorded layout playable with masked content`, async ({ browser, context, page, baseURL }) => {
    const fixture = await startFixture(context, page, baseURL!, [surface]);
    const frame = fixture.frames.get(surface)!;
    // Positive controls: the browser exposes real title, iframe URL and the full referrer.
    const probes = await frame.evaluate(() => ({
      href: location.href, referrer: document.referrer, title: document.title,
      body: document.querySelector('main')?.textContent?.trim(),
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
    assertCleanPackets(fixture.packets.get(surface)!, probes.href, probes.referrer);
    await expectPlayable(browser, fixture.packets.get(surface)!);
  });

  test(`${surface} SDK uploads stay clean after an inline error and a parent-origin resource load`, async ({ context, page, baseURL }) => {
    const moduleUrl = `${baseURL}/sdk-module-probe.js`;
    const moduleRequests: string[] = [];
    page.on('request', request => {
      if (request.url() === moduleUrl) moduleRequests.push(request.url());
    });
    const fixture = await startFixture(context, page, baseURL!, [surface], {
      collectorReply: `EXTRACT 601 {"1":"~location.href","2":"title","3":"main p"}\nMODULE ${moduleUrl} 1`,
    });
    const frame = fixture.frames.get(surface)!;
    await expect.poll(() => fixture.packets.get(surface)?.some(packet => packet.p?.length)).toBe(true);

    await frame.evaluate(async src => {
      const image = new Image();
      image.src = src;
      document.querySelector('main')!.append(image);
      await image.decode();
    }, fixture.parentImage);
    await expect.poll(() => frame.evaluate(src =>
      performance.getEntriesByName(src, 'resource').length, fixture.parentImage)).toBeGreaterThan(0);
    await frame.locator('#script-error').click();
    const observed = await frame.evaluate(() => ({
      href: location.href, referrer: document.referrer,
      error: (window as unknown as { errorProbe: { source: string; stack: string } }).errorProbe,
    }));
    expect(observed.href).toContain(query);
    expect(observed.error.source).toBe(observed.href);
    expect(observed.error.stack).toContain(observed.href);
    await frame.evaluate(() => {
      const link = document.createElement('a');
      link.href = location.href;
      link.textContent = 'Same-window link';
      link.addEventListener('click', event => event.preventDefault());
      document.querySelector('main')!.prepend(link);
    });
    const link = frame.getByRole('link', { name: 'Same-window link' });
    await expect(link).toHaveAttribute('href', observed.href);
    await link.click();
    await link.click({ button: 'right' });

    // A visible mutation after both probes guarantees a new SDK upload.
    await frame.evaluate(() => {
      const marker = document.createElement('span');
      marker.id = 'flush-after-diagnostics';
      document.querySelector('main')!.append(marker);
    });
    await expect.poll(() => JSON.stringify(fixture.packets.get(surface)), {
      timeout: 12000,
    }).toContain('id=flush-after-diagnostics');
    const packets = fixture.packets.get(surface)!;
    const types = packets.flatMap(packet => packet.a.map(event => event[1]));
    expect(types).toEqual(expect.arrayContaining([9, 48]));
    assertCleanPackets(packets, observed.href, observed.referrer);
    expect(types).not.toContain(31);
    expect(types).not.toContain(40);
    expect(moduleRequests).toEqual([]);
    await test.info().attach('observed-clarity-events', {
      body: JSON.stringify(observedTypes(packets)), contentType: 'application/json',
    });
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
  const fixture = await startFixture(context, page, baseURL!, ['banner'], { legacy: true });
  await expect.poll(() => fixture.events.has('initial-banner')).toBe(true);
  const first = fixture.events.get('initial-banner')!;
  expect(first.clarity_session_id).toBeUndefined();
  expect(first.clarity_replay_url).toBeUndefined();
  expect(first.clarity_replay_outcome).not.toBe('started');
});

for (const scenario of ['transparent', 'offscreen Escape'] as const) {
  test(`unseen welcome does not start replay: ${scenario}`, async ({ context, page, baseURL }) => {
    const transparent = scenario === 'transparent';
    const fixture = await startFixture(context, page, baseURL!, ['welcome'], {
      welcomeStyle: transparent ? 'opacity:0' : 'position:fixed;top:2500px',
    });
    const frame = fixture.frames.get('welcome')!;
    const hostIframe = page.locator('iframe[name="welcome"]');
    await expect(frame.getByRole('heading', { name: 'Welcome to ZenUML Lite' })).toBeAttached();
    if (transparent) {
      await expect(hostIframe).toHaveCSS('opacity', '0');
      await expect(hostIframe).toBeInViewport();
    } else {
      await expect(hostIframe).not.toBeInViewport();
      await hostIframe.evaluate(el => (el as HTMLElement).focus({ preventScroll: true }));
      await frame.locator('#welcome-title').evaluate(el => (el as HTMLElement).focus({ preventScroll: true }));
      await expect.poll(() => hostIframe.evaluate(el => document.activeElement === el)).toBe(true);
      await page.keyboard.press('Escape');
      await expect.poll(() => frame.evaluate(() =>
        (window as unknown as { requestedClose?: { method: string } }).requestedClose?.method)).toBe('escape');
      await expect(hostIframe).not.toBeInViewport();
      // Forge may still retain the iframe during close. Make an observer update
      // possible during that interval and leave the iframe attached.
      await hostIframe.evaluate(el => { (el as HTMLElement).style.top = '0'; });
    }
    await page.waitForTimeout(750);
    expect.soft(fixture.welcomeEvents, 'legacy Mixpanel exposure and dismissal').toEqual(transparent
      ? ['welcome_shown'] : ['welcome_shown', 'welcome_dismissed']);
    expect.soft(fixture.welcomeRequests, 'opt-out/geo/SDK/collector activity').toEqual([]);
    expect(fixture.packets.get('welcome')?.length ?? 0).toBe(0);
  });
}

test('welcome closed while the geo check is pending does not load the recorder', async ({ context, page, baseURL }) => {
  let releaseGeo!: () => void;
  const fixture = await startFixture(context, page, baseURL!, ['welcome'], {
    waitForGeo: new Promise<void>(resolve => { releaseGeo = resolve; }),
  });
  const frame = fixture.frames.get('welcome')!;
  try {
    await expect.poll(() => fixture.welcomeRequests).toContain('geo');
    await expect.poll(() => fixture.welcomeEvents).toEqual(['welcome_shown']);
    await frame.getByRole('button', { name: 'Close welcome' }).click();
    await expect.poll(() => frame.evaluate(() =>
      (window as unknown as { requestedClose?: { method: string } }).requestedClose?.method)).toBe('close_button_pointer');
  } finally {
    releaseGeo();
  }
  await page.waitForTimeout(750);
  expect(fixture.welcomeRequests).toEqual(['opt-out', 'geo']);
  expect(fixture.packets.get('welcome')?.length ?? 0).toBe(0);
});

for (const method of ['close_button_pointer', 'close_button_keyboard', 'escape', 'host_close']) {
  test(`${method} drops the first replay upload even when the SDK is already compressing it`, async ({ context, page, baseURL }) => {
    await context.addInitScript(() => {
      if (!location.pathname.endsWith('/replay-frame/welcome')) return;
      const compression = Response.prototype.arrayBuffer;
      const gate = new Promise<void>(resolve => {
        Object.assign(window, { releaseCompression: resolve });
      });
      Response.prototype.arrayBuffer = async function () {
        if (this.url) return compression.call(this);
        Object.assign(window, { compressingReplay: true });
        await gate;
        return compression.call(this);
      };
    });
    const fixture = await startFixture(context, page, baseURL!, ['welcome']);
    const frame = fixture.frames.get('welcome')!;
    await frame.waitForFunction(() => 'compressingReplay' in window);
    expect(fixture.packets.get('welcome')?.length ?? 0).toBe(0);
    if (method === 'host_close') {
      await frame.evaluate(async () =>
        (window as unknown as { triggerHostClose: () => Promise<void> }).triggerHostClose());
    } else {
      const close = frame.getByRole('button', { name: 'Close welcome' });
      if (method === 'close_button_pointer') await close.click();
      if (method === 'close_button_keyboard') await close.press('Enter');
      if (method === 'escape') await frame.locator('#welcome-title').press('Escape');
      await expect.poll(() => frame.evaluate(() =>
        (window as unknown as { requestedClose?: { method: string } }).requestedClose?.method)).toBe(method);
    }
    await frame.evaluate(() => (window as unknown as { releaseCompression: () => void }).releaseCompression());
    await page.waitForTimeout(750);
    expect(fixture.welcomeEvents).toEqual(method === 'host_close'
      ? ['welcome_shown'] : ['welcome_shown', 'welcome_dismissed']);
    expect(fixture.packets.get('welcome')?.length ?? 0).toBe(0);
  });
}

test('welcome starts replay only after a transparent host makes it visible', async ({ context, page, baseURL }) => {
  const fixture = await startFixture(context, page, baseURL!, ['welcome'], { welcomeStyle: 'opacity:0' });
  const iframe = page.locator('iframe[name="welcome"]');
  await fixture.probe('welcome', 'while-transparent');
  expect(fixture.welcomeRequests).toEqual([]);
  await expect.poll(() => fixture.welcomeEvents).toEqual(['welcome_shown']);
  await iframe.evaluate(el => { (el as HTMLElement).style.opacity = '1'; });
  await expect.poll(() => fixture.welcomeEvents).toEqual(['welcome_shown']);
  await expect.poll(() => fixture.packets.get('welcome')?.length ?? 0).toBeGreaterThan(0);
  await iframe.evaluate(el => { (el as HTMLElement).style.opacity = '0'; });
  await iframe.evaluate(el => { (el as HTMLElement).style.opacity = '1'; });
  await fixture.probe('welcome', 'after-reveal');
  expect(fixture.welcomeEvents).toEqual(['welcome_shown']);
  expect(fixture.welcomeRequests.filter(request => request === 'opt-out')).toEqual(['opt-out']);
});

for (const registration of ['reject', 'pending'] as const) {
  test(`welcome counts exposure when close registration is ${registration} without starting replay`, async ({ context, page, baseURL }) => {
    const fixture = await startFixture(context, page, baseURL!, ['welcome'], { closeRegistration: registration });
    await expect.poll(() => fixture.welcomeEvents).toEqual(['welcome_shown']);
    if (registration === 'pending') {
      await page.waitForTimeout(5_100);
      await fixture.frames.get('welcome')!.evaluate(() =>
        (window as unknown as { releaseCloseRegistration: () => void }).releaseCloseRegistration());
    }
    await page.waitForTimeout(250);
    expect(fixture.welcomeRequests).toEqual([]);
    expect(fixture.packets.get('welcome')?.length ?? 0).toBe(0);
  });
}

test('welcome counts exposure when the browser has no visibility API', async ({ context, page, baseURL }) => {
  await context.addInitScript(() => {
    Object.defineProperty(window, 'IntersectionObserverEntry', { value: undefined });
  });
  const fixture = await startFixture(context, page, baseURL!, ['welcome']);
  await expect.poll(() => fixture.welcomeEvents).toEqual(['welcome_shown']);
  await page.waitForTimeout(250);
  expect(fixture.welcomeRequests).toEqual([]);
});

test('welcome gives up recording when the frame becomes visible after the deadline', async ({ context, page, baseURL }) => {
  const fixture = await startFixture(context, page, baseURL!, ['welcome'], { welcomeStyle: 'opacity:0' });
  await expect.poll(() => fixture.welcomeEvents).toEqual(['welcome_shown']);
  await page.waitForTimeout(5_100);
  await page.locator('iframe[name="welcome"]').evaluate(el => { (el as HTMLElement).style.opacity = '1'; });
  await page.waitForTimeout(250);
  expect(fixture.welcomeEvents).toEqual(['welcome_shown']);
  expect(fixture.welcomeRequests).toEqual([]);
});

for (const surface of ['editor', 'fullscreen', 'insert_hint'] as const) {
  test(`${surface} does not record or call stats.zenuml.com when the browser sends Global Privacy Control`, async ({ context, page, baseURL }) => {
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true });
    });
    const statsRequests: string[] = [];
    context.on('request', request => {
      if (new URL(request.url()).origin === 'https://stats.zenuml.com') statsRequests.push(request.url());
    });
    const fixture = await startFixture(context, page, baseURL!, [surface]);
    const frame = fixture.frames.get(surface)!;
    expect(await frame.evaluate(() => navigator.globalPrivacyControl)).toBe(true);
    await expect.poll(async () => (await fixture.probe(surface, `gpc-${surface}`)).clarity_replay_outcome, {
      timeout: 10_000,
    }).toBe('skipped_gpc');
    await page.waitForTimeout(750);
    expect(statsRequests).toEqual([]);
    expect(fixture.packets.get(surface)?.length ?? 0).toBe(0);
  });
}
