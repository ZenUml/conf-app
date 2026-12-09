/**
 * Bound a promise by a time budget. Two semantics, named so a reader knows at
 * the call site whether a timeout throws:
 *
 * - `withTimeout`  — reject with `onTimeout()` when `ms` elapses first.
 * - `withDeadline` — resolve with `fallback` when `ms` elapses first.
 *
 * Both always clear their timer when `work` settles first, so a finished
 * operation does not keep a pending timer (and its closure) alive for the rest
 * of the budget. Neither cancels `work`: it keeps running and its late result
 * is ignored. A rejection of `work` propagates (unless the timeout already
 * won, in which case it is ignored rather than left unhandled).
 *
 * Dependency-free so `functions/` can import it too.
 */

/** Reject with `onTimeout()` when `ms` elapses before `work` settles. Always clears its timer. */
export function withTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      // A throwing factory must still settle the promise: rethrown here it
      // would escape the timer and leave a caller of hung work waiting forever.
      try {
        reject(onTimeout());
      } catch (err) {
        reject(err);
      }
    }, ms);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err: unknown) => { clearTimeout(timer); reject(err); },
    );
  });
}

/** Resolve with `fallback` when `ms` elapses before `work` settles. Always clears its timer. */
export function withDeadline<T, F>(work: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  return new Promise<T | F>((resolve, reject) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err: unknown) => { clearTimeout(timer); reject(err); },
    );
  });
}
