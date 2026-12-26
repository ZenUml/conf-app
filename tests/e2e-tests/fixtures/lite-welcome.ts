import type { BrowserContext } from '@playwright/test';

interface Target {
  origin: string;
  appId: string;
  environmentId: string;
  local?: boolean;
  unassigned?: boolean;
  survey?: boolean;
  savedDiagram?: 'other' | 'edited' | 'own' | 'sample';
  coldClose?: boolean;
  creatorFailure?: 'error' | 'timeout' | 'incomplete';
}

const experiment = 'lite-welcome-v1';

/** Scope the SDK response fixture to one app install in the test browser. */
export async function installWelcomeFixture(context: BrowserContext, target: Target) {
  const calls = { claims: 0, closedBanners: 0, lookups: 0, creatorSearches: 0, diagramReads: 0, listingReads: 0 };
  type Action = 'claim' | 'close' | 'lookup' | 'creator-search' | 'diagram' | 'listing';
  await context.exposeBinding('recordLiteWelcomeFixture', ({ frame }, kind: Action) => {
    const url = new URL(frame.url());
    if (!url.pathname.startsWith(`/${target.appId}/${target.environmentId}/`)) return false;
    if (kind === 'lookup') { calls.lookups++; return true; }
    if (kind === 'creator-search') return ++calls.creatorSearches;
    if (kind === 'diagram') return ++calls.diagramReads;
    if (kind === 'listing') return ++calls.listingReads;
    if (kind === 'claim') return ++calls.claims === 1;
    calls.closedBanners++;
    return true;
  });

  await context.addInitScript(({ origin, appId, environmentId, local, unassigned, survey, savedDiagram, creatorFailure, coldClose, experiment }) => {
    if (window === window.top || !Array.from(location.ancestorOrigins).includes(origin)
      || !location.pathname.startsWith(`/${appId}/${environmentId}/`)
      || (local ? location.origin !== origin : !location.hostname.endsWith('.atlassian-dev.net'))) return;

    type Payload = { path?: string; method?: string; invokeType?: string; restPath?: string; fetchRequestInit?: { method?: string } };
    type Call = (operation: string, payload?: Payload) => Promise<unknown>;
    const root = globalThis as typeof globalThis & {
      __bridge?: { callBridge: Call };
      recordLiteWelcomeFixture(kind: Action): Promise<boolean | number>;
    };
    let bridge: { callBridge: Call } | undefined;
    const response = (body: unknown) => ({ success: true, payload: { status: 200, headers: {}, body } });
    const listing = { status: 200, headers: { 'content-type': 'application/json' }, body: '{"results":[]}' };
    const jsonResponse = (body: unknown, status = 200) => ({ ...listing, status, body: JSON.stringify(body) });
    const type = 'ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence';
    const raw = JSON.stringify(savedDiagram === 'sample' ? { samplePageId: '42' } : { title: 'Saved fixture diagram' });
    const diagram = { id: '522', type, pageId: '42', body: { raw: { value: raw } } };
    let isBanner = false;
    let submissionAttempts = 0;
    const invitation = survey ? {
      uuid: '71861d63-dc0b-4a75-8a04-724711577d70', revision: 1, expiresAt: '2099-01-01T00:00:00Z',
      title: 'Help improve ZenUML', question: 'Which areas need work?',
      options: [{ id: 'editing', label: 'Editing' }, { id: 'display', label: 'Display' }],
    } : null;

    Object.defineProperty(root, '__bridge', {
      configurable: true,
      get: () => bridge,
      set(value: { callBridge: Call }) {
        const call = value.callBridge.bind(value);
        bridge = {
          ...value,
          async callBridge(operation, payload) {
            if (operation === 'getContext') {
              const result = await call(operation, payload) as { moduleKey?: string; extension?: { modal?: { macroMode?: string } } };
              isBanner = result?.moduleKey === 'zenuml-page-banner' && !result.extension?.modal?.macroMode;
              return result;
            }
            if (operation === 'initFeatureFlags') return { feature_flags: {} };
            if (operation === 'trackFeatureFlagEvent') return true;
            if (operation === 'invoke' && payload?.invokeType === 'ui-remote-fetch') {
              // Keep all Remote writes from this test install in the fixture.
              const path = new URL(payload.path ?? '/', origin).pathname;
              if (path === '/api/targeted-survey' && payload.method === 'GET') {
                await root.recordLiteWelcomeFixture('lookup');
                if (unassigned) return response({ survey: null });
                return response({ survey: invitation, WELCOME_PILOT: { arm: 'welcome', experiment, expires_at: '2099-01-01T00:00:00Z' } });
              }
              if (survey && path === '/api/targeted-survey') {
                if (payload.method === 'PUT') return response({
                  claimed: true, claimToken: '8cf98cab-47a4-44cf-afce-b8f969a29b10', leaseMs: 15000,
                });
                if (payload.method === 'PATCH') return response({ ok: true });
                if (payload.method === 'POST') return response({ ok: ++submissionAttempts > 1 });
              }
              if (path === '/api/welcome-pilot' && payload.method === 'POST') {
                return response({ claimed: await root.recordLiteWelcomeFixture('claim') });
              }
              return response({});
            }
            if (operation === 'fetchProduct') {
              const method = (payload?.fetchRequestInit?.method ?? 'GET').toUpperCase();
              if (method !== 'GET') throw new Error('The welcome fixture allows only read-only Confluence requests');
              const url = new URL(payload?.restPath ?? '/', origin);
              if (isBanner && url.pathname === '/wiki/rest/api/search') {
                const attempt = await root.recordLiteWelcomeFixture('creator-search');
                const cql = url.searchParams.get('cql') ?? '';
                if (!cql.includes('creator = currentUser()') || !cql.includes('zenuml-content-sequence')
                  || !cql.includes('zenuml-content-graph') || url.searchParams.get('limit') !== '1') {
                  return jsonResponse({ message: 'Unexpected creator query' }, 400);
                }
                if ((attempt === 1 || coldClose) && creatorFailure === 'error') return jsonResponse({ results: [] }, 503);
                if ((attempt === 1 || coldClose) && creatorFailure === 'timeout') return new Promise(() => {});
                if ((attempt === 1 || coldClose) && creatorFailure === 'incomplete') {
                  return jsonResponse({ results: [], size: 0, totalSize: 1, _links: { next: '/wiki/rest/api/search?cursor=fixture' } });
                }
                const results = savedDiagram === 'own' || savedDiagram === 'sample'
                  ? [{ content: { id: diagram.id, type } }] : [];
                return jsonResponse({ results, size: results.length, totalSize: results.length, _links: {} });
              }
              if (isBanner && url.pathname === '/wiki/api/v2/custom-content/522') {
                await root.recordLiteWelcomeFixture('diagram');
                return jsonResponse(diagram);
              }
              if (isBanner && url.pathname === '/wiki/api/v2/custom-content') {
                await root.recordLiteWelcomeFixture('listing');
                return jsonResponse({ results: savedDiagram ? [diagram] : [] });
              }
              if (
                /^\/wiki\/api\/v2\/pages\/\d+\/properties$/.test(url.pathname)
                && url.searchParams.get('key')?.startsWith('zenuml-unplaced-diagrams')
              ) return listing;
            }
            if (operation === 'close' && isBanner) {
              if (coldClose) {
                // Observe the native close call without holding the bridge open.
                void root.recordLiteWelcomeFixture('close').catch(() => {});
                return call(operation, payload);
              }
              await root.recordLiteWelcomeFixture('close');
            }
            return call(operation, payload);
          },
        };
      },
    });
    localStorage.setItem('mockWhatsNewEnabled', 'false');
  }, { ...target, experiment });

  return calls;
}

/** Use the same spec with a local iframe host and the product's real entry point. */
export async function installLocalWelcomeHost(context: BrowserContext, target: Target, originalPath: string) {
  const assets = `/${target.appId}/${target.environmentId}`;
  const gallery = `/wiki/apps${assets}/zenuml-diagram-gallery`;
  // The local project is hermetic, even if future app code introduces a new network client.
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === target.origin ? route.fallback() : route.abort(),
  );
  await context.route(url => url.origin === target.origin && [originalPath, gallery].includes(url.pathname),
    route => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>Isolated Confluence page</title>
        <main><h1>Original test page</h1></main>
        <style>body{margin:0}iframe{border:0}.gallery{width:100%;height:850px}.modal{position:absolute;top:30px;left:30px;width:950px;height:460px}</style>
        <script>
          window.openWelcomeModal = options => {
            window.onWelcomeClose = options.onClose;
            const iframe = document.createElement('iframe');
            iframe.className = 'modal';
            iframe.src = '${assets}/modal.html?' + new URLSearchParams({ context: JSON.stringify(options.context) });
            document.body.append(iframe);
          };
        </script>
        <iframe class="${new URL(route.request().url()).pathname === gallery ? 'gallery' : 'banner'}"
          src="${assets}/${new URL(route.request().url()).pathname === gallery ? 'gallery' : 'banner'}.html"></iframe>`,
    }),
  );
  await context.route(url => url.origin === target.origin && url.pathname.startsWith(assets + '/') && url.pathname.endsWith('.html'),
    route => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><base href="/"><div id="app"></div>
        <script>
          const gallery = location.pathname.endsWith('/gallery.html');
          const modal = location.pathname.endsWith('/modal.html');
          const productLocation = parent.location.href;
          window.__bridge = { async callBridge(operation, payload) {
            if (operation === 'getContext') return {
              accountId: 'fixture-account', cloudId: 'fixture-cloud', siteUrl: location.origin,
              environmentType: 'DEVELOPMENT', moduleKey: gallery ? 'zenuml-diagram-gallery-page' : 'zenuml-page-banner',
              extension: { type: gallery ? 'confluence:globalPage' : 'confluence:pageBanner',
                location: productLocation, content: {id:'42',type:'page'}, space: {id:'1',key:'DEMO'},
                ...(modal ? {modal: JSON.parse(new URLSearchParams(location.search).get('context'))} : {}) }
            };
            if (operation === 'openModal') parent.openWelcomeModal(payload);
            else if (operation === 'close' && modal) {
              const frame = frameElement;
              parent.onWelcomeClose(payload);
              frame.remove();
            } else if (operation === 'close' && ${Boolean(target.coldClose)} && !gallery) frameElement.remove();
            else if (operation === 'navigate') parent.location.assign(payload.url);
            else if (operation === 'fetchProduct') return {
              status: 200, body: '{"results":[],"displayName":"Fixture"}', headers: {'content-type':'application/json'}
            };
            return true;
          }};
        </script>
        <script type="module" src="/src/forgeIndex.ts"></script>`,
    }),
  );
}

// The configured parent can be the space homepage. Confluence redirects that
// ID to /overview, where the ordinary published-page welcome is ineligible.
export async function publishedChild(page: import('@playwright/test').Page, origin: string) {
  const { testConfig } = await import('../config/test-config.js');
  const children = await page.request.get(origin + '/wiki/api/v2/pages/' + testConfig.parentPageId + '/children?limit=5&sort=id');
  if (!children.ok()) throw new Error('Could not find published pages: ' + children.status());
  const { results } = await children.json();
  const child = results.find((item: { status: string; id: string }) => item.status === 'current' && /^\d+$/.test(item.id));
  if (!child) throw new Error('The page banner test needs a published child page');
  return new URL(testConfig.pageUrl(child.id)).pathname;
}
