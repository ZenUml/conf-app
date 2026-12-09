/** Thrown by `callRemote` for a non-200/201 answer; classify on `status` and
 * `errorCode`, never on the message text (#927). Own module so specs that mock
 * `@/utils/requestUtil` keep the real class. */
export class RemoteCallError extends Error {
  /** The backend's `{ error: '<snake_case code>' }`, when the body carries one. */
  readonly errorCode: string | undefined;

  constructor(readonly status: number, body: unknown) {
    super(`HTTP ${status}: ${(typeof body === 'string' ? body : JSON.stringify(body)) || 'No body'}`);
    this.name = 'RemoteCallError';
    const code = (body as { error?: unknown } | null)?.error;
    this.errorCode = typeof code === 'string' && /^[a-z_]{1,64}$/.test(code) ? code : undefined;
  }
}
