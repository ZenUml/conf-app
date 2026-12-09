/**
 * SHA-256 of a UTF-8 string as lowercase hex (#891). Runs in the browser,
 * Cloudflare Pages and Forge Functions. The Magic viewer and
 * functions/magic-writeback.ts must hash the same Mermaid source to the same
 * string, so do not trim or normalise the input.
 */

// The Forge bundler's tsconfig declares neither the DOM lib nor Node globals,
// so a bare `crypto` fails type-checking there (TS2339). Narrow to what we
// call; the runtime object is the same `globalThis.crypto`. Read it per call,
// as the copies this replaced did, so a swapped global is honoured.
type WebCrypto = { subtle: { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> } };
const webCrypto = (): WebCrypto => (globalThis as unknown as { crypto: WebCrypto }).crypto;

export function bytesToHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let hex = '';
  for (let i = 0; i < view.length; i++) hex += view[i].toString(16).padStart(2, '0');
  return hex;
}

export async function sha256Hex(value: string): Promise<string> {
  return bytesToHex(await webCrypto().subtle.digest('SHA-256', new TextEncoder().encode(value)));
}
