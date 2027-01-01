import { describe, expect, it, vi } from 'vitest';
import { failureCode, redactPath, withDiagnostics } from '../e2e-tests/helpers/failureDiagnostics';

// The output goes to a public run log.
describe('e2e failure diagnostics', () => {
  it.each([
    ['https://app.example.test/abc123/assets/sourcemap-x1.js?v=1', '…/assets/sourcemap-x1.js'],
    ['https://app.example.test/abc123/vendor/mermaid/chunks/c-1.mjs', '…/vendor/mermaid/chunks/c-1.mjs'],
    ['https://site.example.test/wiki/spaces/SECRETKEY/pages/123456/Secret+Title?token=t', '/wiki/spaces/*/pages/*/*'],
    ['https://site.example.test/wiki/api/v2/custom-content/987', '/wiki/api/v2/custom-content/*'],
    ['data:text/javascript,secret', '(data)'],
    ['not a url', '(unparsable)'],
  ])('redacts %s', (url, expected) => {
    expect(redactPath(url)).toBe(expected);
  });

  it('keeps only fixed Chromium failure names', () => {
    expect(failureCode('net::ERR_CONNECTION_RESET')).toBe('net::ERR_CONNECTION_RESET');
    expect(failureCode('blocked by https://site.example.test')).toBe('failed');
    expect(failureCode(undefined)).toBe('failed');
  });

  it('prints the state and rethrows the original error', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const failure = new Error('timed out');
    await expect(withDiagnostics('wait', () => Promise.reject(failure), async () => ({ editable: 0 }))).rejects.toBe(failure);
    await expect(withDiagnostics('wait', () => Promise.reject(failure), () => Promise.reject(new Error('closed')))).rejects.toBe(failure);
    expect(log.mock.calls.map(([line]) => line)).toEqual(['[diag] wait {"editable":0}', '[diag] wait unavailable']);
    log.mockRestore();
  });
});
