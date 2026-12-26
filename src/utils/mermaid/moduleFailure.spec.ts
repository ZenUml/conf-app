import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeMermaidModuleFailure, INCOMPLETE_BYTES } from './moduleFailure';

const BASE = 'https://cdn.example.test/app/_ctx_SECRETCONTEXT/hash/vendor/mermaid/';
const CHUNKS = `${BASE}chunks/mermaid.esm.min/`;
const ENTRY = `${BASE}mermaid.esm.min.mjs`;
const SHARED = `${CHUNKS}chunk-N6HA57SN.mjs`;
const DAGRE = `${CHUNKS}dagre-HYZIYJDO.mjs`;

const entry = (name: string, over: Record<string, unknown> = {}) => ({
  name, nextHopProtocol: 'h2', decodedBodySize: 5000, encodedBodySize: 1000, transferSize: 1300, responseStatus: 200, ...over,
});
const EMPTY = { nextHopProtocol: 'http/1.1', decodedBodySize: 0, encodedBodySize: 0, transferSize: 300 };
const timings = (...entries: object[]) =>
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue(entries as unknown as PerformanceEntryList);

const missingExport = new SyntaxError(`The requested module '${SHARED}' doesn't provide an export named: 'a'`);
const noInitialize = new Error(`mermaid module at ${ENTRY} has no initialize()`);
const noRender = new TypeError('O.render is not a function');
const loadFailed = (url: string) => new TypeError(`error loading dynamically imported module: ${url}`);

afterEach(() => vi.restoreAllMocks());

describe('describeMermaidModuleFailure', () => {
  it('names the module and its empty download for a missing export (signature A)', () => {
    timings(entry(ENTRY), entry(SHARED, EMPTY));
    expect(describeMermaidModuleFailure(missingExport)).toEqual({
      failure_reason: 'Mermaid requested module lacks an export: chunk-N6HA57SN.mjs',
      mermaid_module_file: 'chunk-N6HA57SN.mjs',
      mermaid_module_timing: 'zero',
      mermaid_module_entry_count: 1,
      mermaid_module_protocol: 'http/1.1',
      mermaid_module_decoded_bytes: 0,
      mermaid_module_transfer_bytes: 300,
      mermaid_module_http_status: 200,
    });
  });

  it('reads the entry module for signature B', () => {
    timings(entry(ENTRY, EMPTY));
    expect(describeMermaidModuleFailure(noInitialize)).toMatchObject({
      failure_reason: 'Mermaid module has no initialize(): mermaid.esm.min.mjs', mermaid_module_timing: 'zero',
    });
  });

  it('infers the module from the timings for signature C, whose message names none', () => {
    timings(entry(ENTRY), entry(SHARED), entry(DAGRE, EMPTY));
    expect(describeMermaidModuleFailure(noRender)).toMatchObject({
      failure_reason: 'Mermaid layout module has no render(): dagre-HYZIYJDO.mjs', mermaid_module_timing: 'zero',
    });
  });

  it('finds a module cut off inside its first bytes: Firefox reports the received bytes, not 0', () => {
    timings(entry(ENTRY), entry(DAGRE, { ...EMPTY, decodedBodySize: 20, encodedBodySize: 20, transferSize: 320 }));
    expect(describeMermaidModuleFailure(noRender)).toMatchObject({
      mermaid_module_file: 'dagre-HYZIYJDO.mjs', mermaid_module_timing: 'nonzero', mermaid_module_decoded_bytes: 20,
    });
  });

  it('reports the empty chunk when Chromium blames the module that imported it', () => {
    timings(entry(ENTRY), entry(SHARED, EMPTY));
    expect(describeMermaidModuleFailure(new TypeError(`Failed to fetch dynamically imported module: ${ENTRY}`))).toMatchObject({
      failure_reason: 'Mermaid dynamically imported module failed to load: chunk-N6HA57SN.mjs',
      mermaid_module_file: 'chunk-N6HA57SN.mjs',
    });
  });

  describe('keeps four situations apart', () => {
    it('no entry for the module', () => {
      timings(entry(ENTRY));
      expect(describeMermaidModuleFailure(missingExport)).toEqual({
        failure_reason: 'Mermaid requested module lacks an export: chunk-N6HA57SN.mjs',
        mermaid_module_file: 'chunk-N6HA57SN.mjs',
        mermaid_module_timing: 'no_entry',
        mermaid_module_entry_count: 0,
      });
    });

    it('an entry whose sizes are not supported', () => {
      timings({ name: SHARED });
      expect(describeMermaidModuleFailure(missingExport)).toEqual({
        failure_reason: 'Mermaid requested module lacks an export: chunk-N6HA57SN.mjs',
        mermaid_module_file: 'chunk-N6HA57SN.mjs',
        mermaid_module_timing: 'unreadable',
        mermaid_module_entry_count: 1,
      });
    });

    it('an entry the browser masked with zeros (redirected request) is not a measured 0', () => {
      const masked = { nextHopProtocol: '', decodedBodySize: 0, encodedBodySize: 0, transferSize: 0 };
      timings(entry(ENTRY), entry(DAGRE, masked));
      expect(describeMermaidModuleFailure(noRender)).toEqual({
        failure_reason: 'Mermaid layout module has no render(): dagre-HYZIYJDO.mjs',
        mermaid_module_file: 'dagre-HYZIYJDO.mjs',
        mermaid_module_timing: 'unreadable',
        mermaid_module_entry_count: 1,
        mermaid_module_http_status: 200,
      });
    });

    it('several entries: keeps the failed attempt, the count, and how the last one ended', () => {
      timings(entry(SHARED, EMPTY), entry(SHARED));
      expect(describeMermaidModuleFailure(missingExport)).toMatchObject({
        mermaid_module_timing: 'zero', mermaid_module_decoded_bytes: 0, mermaid_module_protocol: 'http/1.1',
        mermaid_module_entry_count: 2, mermaid_module_latest_timing: 'nonzero',
      });
    });
  });

  it('does not blame a module that recovered on retry when the message names none', () => {
    timings(entry(SHARED, EMPTY), entry(SHARED), entry(DAGRE, EMPTY));
    expect(describeMermaidModuleFailure(noRender)?.mermaid_module_file).toBe('dagre-HYZIYJDO.mjs');
  });

  it('says so when no module can be identified', () => {
    timings(entry(ENTRY), entry(DAGRE));
    expect(describeMermaidModuleFailure(noRender)).toEqual({
      failure_reason: 'Mermaid layout module has no render(): unidentified', mermaid_module_timing: 'not_identified',
    });
  });

  it('works when the Performance API throws', () => {
    vi.spyOn(performance, 'getEntriesByType').mockImplementation(() => { throw new Error('blocked'); });
    expect(describeMermaidModuleFailure(missingExport)).toMatchObject({ mermaid_module_timing: 'no_entry' });
  });

  it('never carries a URL, the context segment, or text from the error', () => {
    const wild = `${BASE}secret diagram text`;
    timings(entry(SHARED, { ...EMPTY, nextHopProtocol: 'SECRET-proto' }), entry(`${CHUNKS}a b?token=SECRET.mjs`, EMPTY));
    const all = [missingExport, noInitialize, noRender, loadFailed(DAGRE), loadFailed(wild),
      new SyntaxError(`The requested module '${CHUNKS}Customer Secret.mjs' doesn't provide an export named: 'SECRET'`)]
      .map((e) => JSON.stringify(describeMermaidModuleFailure(e)));
    for (const text of all) expect(text).not.toMatch(/https?:|_ctx_|SECRET|secret|\/vendor|\?/);
  });

  it.each([
    new Error("Parse error on line 2: The requested module 'x'"),
    new TypeError("can't access property \"styles\", t is undefined"),
    new Error('svg element not in render tree'),
    new Error('No diagram type detected: error loading dynamically imported module text typed by a user'),
    'plain',
    null,
  ])('leaves other failures alone: %s', (error) => {
    const read = timings(entry(SHARED, EMPTY));
    expect(describeMermaidModuleFailure(error)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('no shipped module is small enough to look incomplete', () => {
    const dist = resolve(__dirname, '../../../node_modules/mermaid/dist');
    const dir = `${dist}/chunks/mermaid.esm.min`;
    const files = [`${dist}/mermaid.esm.min.mjs`, ...readdirSync(dir).filter((f) => f.endsWith('.mjs')).map((f) => `${dir}/${f}`)];
    expect(files.length).toBeGreaterThan(50);
    for (const file of files) expect(statSync(file).size, file).toBeGreaterThanOrEqual(INCOMPLETE_BYTES);
    expect(readFileSync(files[0], 'utf8')).toContain('chunks/mermaid.esm.min/');
  });
});
