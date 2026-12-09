/** Thrown by `callRemote` for a non-200/201 answer; classify on `status` (#927).
 * Own module so specs that mock `@/utils/requestUtil` keep the real class. */
export class RemoteCallError extends Error {
  constructor(readonly status: number, body: unknown) {
    super(`HTTP ${status}: ${(typeof body === 'string' ? body : JSON.stringify(body)) || 'No body'}`);
    this.name = 'RemoteCallError';
  }
}
