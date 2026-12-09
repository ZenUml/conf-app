import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';

// #927: callRemote throws a RemoteCallError with `status` and `errorCode`.
// Classify on those, not on a regex over the message text: a change to the
// message format would break such a classifier silently.
describe('no HTTP-status regex over error messages in src', () => {
  it('finds no /HTTP \\d/, /HTTP 404/ or /HTTP (\\d{3})/ pattern outside specs', () => {
    let out = '';
    try {
      out = execFileSync(
        'git',
        ['grep', '-nE', String.raw`/\^?HTTP (\(\\d|\\d|[0-9])`, '--', 'src', ':!*.spec.*', ':!*.stories.*'],
        { encoding: 'utf8' },
      );
    } catch (e: any) {
      if (e.status !== 1) throw e; // 1 = no match
    }
    expect(out.trim().split('\n').filter(Boolean)).toEqual([]);
  });
});
