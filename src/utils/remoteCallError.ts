/**
 * Thrown by `callRemote` when our backend answers with a status other than
 * 200/201. Callers classify on `status` and `errorCode` instead of parsing
 * the message text (#927).
 *
 * `message` keeps the old `HTTP <status>: <body>` text, so logs and any
 * reader not yet migrated see the same string. The body can hold
 * customer-related text: never forward `message` or `bodyPrefix` to
 * analytics; use `status` and `errorCode`.
 *
 * Lives in its own module (not requestUtil.ts) so specs that mock
 * `@/utils/requestUtil` wholesale still get the real class for `instanceof`,
 * the same reason as ForgeRequestError.
 */
export class RemoteCallError extends Error {
  readonly status: number;
  /** Request path without the query string, e.g. `/magic-writeback`. */
  readonly endpoint: string;
  /** The backend's `{ error: '<code>' }`, when it is a short snake_case token. */
  readonly errorCode: string | undefined;
  /** First characters of the body, whitespace collapsed. Diagnostics only. */
  readonly bodyPrefix: string;

  constructor(opts: { status: number; endpoint: string; body: unknown }) {
    const body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    super(`HTTP ${opts.status}: ${body || 'No body'}`);
    this.name = 'RemoteCallError';
    this.status = opts.status;
    this.endpoint = opts.endpoint.split('?')[0];
    this.errorCode = parseErrorCode(opts.body);
    this.bodyPrefix = (body ?? '').replace(/\s+/g, ' ').trim().slice(0, BODY_PREFIX_LENGTH);
  }
}

const BODY_PREFIX_LENGTH = 120;
const ERROR_CODE = /^[a-z_]{1,40}$/;

function parseErrorCode(body: unknown): string | undefined {
  let parsed = body;
  if (typeof body === 'string') {
    try {
      parsed = JSON.parse(body);
    } catch {
      return undefined;
    }
  }
  const code = (parsed as { error?: unknown } | null)?.error;
  return typeof code === 'string' && ERROR_CODE.test(code) ? code : undefined;
}
