import type { BrowserContext } from '@playwright/test';

interface Target {
  origin: string;
  appId: string;
  environmentId: string;
  local?: boolean;
}

const experiment = 'lite-welcome-v1';

/** Scope the SDK response fixture to one app install in the test browser. */
export async function installWelcomeFixture(context: BrowserContext, target: Target) {
  const calls = { claims: 0, closedBanners: 0 };
  await context.exposeBinding('recordLiteWelcomeFixture', ({ frame }, kind: 'claim' | 'close') => {
    const url = new URL(frame.url());
    if (!url.pathname.startsWith(`/${target.appId}/${target.environmentId}/`)) return false;
    if (kind === 'claim') return ++calls.claims === 1;
    calls.closedBanners++;
    return true;
  });

  await context.addInitScript(({ origin, appId, environmentId, local, experiment }) => {
    if (window === window.top || !Array.from(location.ancestorOrigins).includes(origin)
      || !location.pathname.startsWith(`/${appId}/${environmentId}/`)
      || (local ? location.origin !== origin : !location.hostname.endsWith('.atlassian-dev.net'))) return;

    type Payload = { path?: string; method?: string; invokeType?: string; restPath?: string; fetchRequestInit?: { method?: string } };
    type Call = (operation: string, payload?: Payload) => Promise<unknown>;
    const root = globalThis as typeof globalThis & {
      __bridge?: { callBridge: Call };
      recordLiteWelcomeFixture(kind: 'claim' | 'close'): Promise<boolean>;
    };
    let bridge: { callBridge: Call } | undefined;
    const response = (body: unknown) => ({ success: true, payload: { status: 200, headers: {}, body } });
    const listing = { status: 200, headers: { 'content-type': 'application/json' }, body: '{"results":[]}' };
    // Match the installed @forge/bridge evaluator's flag-name lookup format.
    const flag = String(Array.from('lite-welcome-pilot-enabled').reduce((hash, char) =>
      (hash * 33 + char.charCodeAt(0)) >>> 0, 5381));
    let isBanner = false;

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
            if (operation === 'initFeatureFlags') return { feature_flags: { [flag]: { value: true } } };
            if (operation === 'trackFeatureFlagEvent') return true;
            if (operation === 'invoke' && payload?.invokeType === 'ui-remote-fetch') {
              // Keep all Remote writes from this test install in the fixture.
              const path = new URL(payload.path ?? '/', origin).pathname;
              if (path !== '/api/welcome-pilot') return response({});
              return payload.method === 'POST'
                ? response({ claimed: await root.recordLiteWelcomeFixture('claim') })
                : response({ WELCOME_PILOT: { arm: 'welcome', experiment, expires_at: '2099-01-01T00:00:00Z' } });
            }
            if (operation === 'fetchProduct') {
              const method = (payload?.fetchRequestInit?.method ?? 'GET').toUpperCase();
              if (method !== 'GET') throw new Error('The welcome fixture allows only read-only Confluence requests');
              const url = new URL(payload?.restPath ?? '/', origin);
              if (url.pathname === '/wiki/api/v2/custom-content' || (
                /^\/wiki\/api\/v2\/pages\/\d+\/properties$/.test(url.pathname)
                && url.searchParams.get('key')?.startsWith('zenuml-unplaced-diagrams')
              )) return listing;
            }
            if (operation === 'close' && isBanner) await root.recordLiteWelcomeFixture('close');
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
            } else if (operation === 'navigate') parent.location.assign(payload.url);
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
