/**
 * Minimal in-memory Web Locks manager for unit tests. jsdom has no
 * `navigator.locks`; macro iframes of one app share an origin, so in the
 * browser every iframe on the page talks to the same LockManager. Tests that
 * model several iframes install one instance of this on `navigator`.
 *
 * Supports what the app uses: exclusive and shared modes, `ifAvailable`, and
 * FIFO granting. A lock is held until the callback's promise settles.
 */
type Mode = 'exclusive' | 'shared';

interface Waiter {
  mode: Mode;
  grant: () => void;
}

interface LockState {
  held: Mode[];
  queue: Waiter[];
}

export class FakeLockManager {
  private readonly states = new Map<string, LockState>();

  private state(name: string): LockState {
    let s = this.states.get(name);
    if (!s) {
      s = { held: [], queue: [] };
      this.states.set(name, s);
    }
    return s;
  }

  private grantable(s: LockState, mode: Mode): boolean {
    if (s.held.length === 0) return true;
    return mode === 'shared' && s.held.every((m) => m === 'shared');
  }

  private pump(s: LockState): void {
    while (s.queue.length && this.grantable(s, s.queue[0].mode)) {
      s.queue.shift()!.grant();
    }
  }

  request<T>(
    name: string,
    optionsOrCallback: LockOptions | ((lock: Lock | null) => T | Promise<T>),
    maybeCallback?: (lock: Lock | null) => T | Promise<T>,
  ): Promise<T> {
    const options: LockOptions = typeof optionsOrCallback === 'function' ? {} : optionsOrCallback;
    const callback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback)!;
    const mode: Mode = options.mode ?? 'exclusive';
    const s = this.state(name);

    const run = async (): Promise<T> => {
      s.held.push(mode);
      try {
        return await callback({ name, mode } as Lock);
      } finally {
        s.held.splice(s.held.indexOf(mode), 1);
        this.pump(s);
      }
    };

    if (options.ifAvailable) {
      if (s.queue.length === 0 && this.grantable(s, mode)) return run();
      return Promise.resolve().then(() => callback(null));
    }
    if (s.queue.length === 0 && this.grantable(s, mode)) return run();
    return new Promise<T>((resolve, reject) => {
      s.queue.push({ mode, grant: () => { run().then(resolve, reject); } });
    });
  }

  async query(): Promise<LockManagerSnapshot> {
    const held: LockInfo[] = [];
    const pending: LockInfo[] = [];
    for (const [name, s] of this.states) {
      for (const mode of s.held) held.push({ name, mode });
      for (const w of s.queue) pending.push({ name, mode: w.mode });
    }
    return { held, pending };
  }

  /** Number of locks currently held under `name` (test assertions). */
  heldCount(name: string): number {
    return this.states.get(name)?.held.length ?? 0;
  }
}

export function installFakeLocks(): FakeLockManager {
  const locks = new FakeLockManager();
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
  return locks;
}

export function uninstallFakeLocks(): void {
  // jsdom has no LockManager of its own; removing ours restores that.
  delete (navigator as unknown as { locks?: unknown }).locks;
}
