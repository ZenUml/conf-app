/** Runs statements on production D1 one at a time, with a pause, and stops at the first one that is heavy. */
const MAX_ROWS_READ = 10_000;
const MAX_MS = 1_000;

/** 23:00 to 23:45 and 00:20 to 01:00 in Melbourne. */
export function inReleaseWindow(at) {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Australia/Melbourne', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  return (time >= '23:00' && time <= '23:45') || (time >= '00:20' && time <= '01:00');
}

/**
 * `run(sql, params, done)` returns the rows. `done` gets them before the figures are checked, so a write that was too
 * heavy is still recorded. A heavy statement cannot be prevented, only not repeated.
 */
export function careful(db, { pause, clock = Date.now, sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  let first = true;
  return async (sql, params, done = () => {}) => {
    if (!first) await sleep(pause);
    first = false;
    if (inReleaseWindow(clock())) throw new Error('Stopped: this is a release window.');
    const { results, meta } = await db.prepare(sql).bind(...params).all();
    done(results);
    const { rows_read: read, duration } = meta ?? {};
    if (!Number.isFinite(read) || !Number.isFinite(duration)) throw new Error('Stopped: D1 returned no figures for the statement.');
    if (read > MAX_ROWS_READ) throw new Error(`Stopped: a statement read ${read} rows, the limit is ${MAX_ROWS_READ}.`);
    if (duration > MAX_MS) throw new Error(`Stopped: a statement took ${duration} ms, the limit is ${MAX_MS}.`);
    return results;
  };
}
