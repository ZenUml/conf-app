import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetModuleRefetchForTests, refetchFailedModule } from './refetchModule';

const vendor = () => new URL('vendor/mermaid/', document.baseURI).href;
const chunk = () => `${vendor()}chunks/mermaid.esm.min/chunk-A.mjs`;
const failed = (url: string) => new TypeError(`error loading dynamically imported module: ${url}`);

function importMap(keys: string[]) {
  const script = document.createElement('script');
  script.type = 'importmap';
  script.textContent = JSON.stringify({ integrity: Object.fromEntries(keys.map((key) => [key, 'sha384-x'])) });
  document.head.appendChild(script);
}

describe('refetchFailedModule', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    __resetModuleRefetchForTests();
    fetchMock.mockReset().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
    vi.stubGlobal('fetch', fetchMock);
    importMap(['./vendor/mermaid/chunks/mermaid.esm.min/chunk-A.mjs', './assets/app.mjs', 'https://evil.example/vendor/mermaid/x.mjs']);
  });

  afterEach(() => {
    document.head.querySelectorAll('script[type="importmap"]').forEach((s) => s.remove());
    vi.unstubAllGlobals();
  });

  it('reloads the hashed Mermaid module that Firefox names', async () => {
    expect(await refetchFailedModule(failed(chunk()))).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(chunk(), expect.objectContaining({ cache: 'reload', redirect: 'error' }));
  });

  it('requests each module once per page', async () => {
    await refetchFailedModule(failed(chunk()));
    expect(await refetchFailedModule(failed(chunk()))).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a URL on another origin', () => failed('https://evil.example/vendor/mermaid/x.mjs')],
    ['a file without a hash', () => failed(`${vendor()}chunks/mermaid.esm.min/chunk-B.mjs`)],
    ['a hashed file outside vendor/mermaid/', () => failed(new URL('assets/app.mjs', document.baseURI).href)],
    ['a hashed URL with a query added', () => failed(`${chunk()}?x=1`)],
    ['Chromium, which names the importing module', () => new TypeError(`Failed to fetch dynamically imported module: ${chunk()}`)],
    ['a syntax error', () => new Error(`Parse error on line 1: error loading dynamically imported module: ${chunk()}`)],
    ['an error that names no URL', () => new TypeError('Importing a module script failed.')],
    ['a value that is not an Error', () => 'error loading dynamically imported module'],
  ])('requests nothing for %s', async (_, error) => {
    expect(await refetchFailedModule(error())).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['the request fails', () => fetchMock.mockRejectedValue(new TypeError('offline'))],
    ['the server refuses', () => fetchMock.mockResolvedValue({ ok: false, arrayBuffer: async () => new ArrayBuffer(0) })],
  ])('reports no new copy when %s', async (_, arrange) => {
    arrange();
    expect(await refetchFailedModule(failed(chunk()))).toBe(false);
  });
});
