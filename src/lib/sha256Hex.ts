/**
 * SHA-256 of a UTF-8 string as lowercase hex: the one copy (#891).
 *
 * Runs in the browser, Cloudflare Workers/Pages and the Forge Functions
 * runtime (Node 20+). Dependency-free, so `functions/` and Forge entries can
 * import it.
 *
 * Cross-runtime contract: the Magic viewer (`magicSourceHash`) and the backend
 * (`functions/magic-writeback.ts`) must produce the same string for the same
 * Mermaid source. Both call this function; do not trim or normalise input.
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

/** Domain name for the Magic source hash (viewer and functions/magic-writeback.ts). */
export const magicSourceHash = sha256Hex;
