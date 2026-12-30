// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// Half-typed ZenUML that made the parser in @zenuml/core 4.13.1 allocate until
// the browser tab crashed. The editor parses on every pause in typing, so the
// text only has to exist for a moment.
const HALF_TYPED = ['<< A{newnew', '<<.m{).n', 'B<< x{ x@Actor', '= <<x{ B\n A ] -->', '}->-->g<<B{>>Aif'];

// A regression exhausts memory, so each parse runs in its own process with a
// heap cap and a timeout instead of taking the test worker down.
function parseInChild(code: string) {
  const script = `
    import { validate } from '@zenuml/core/parser';
    process.stdout.write(JSON.stringify(validate(process.argv[1]).pass));
  `;
  const { status, signal, stdout } = spawnSync(
    process.execPath,
    ['--max-old-space-size=256', '--input-type=module', '--eval', script, '--', code],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL' },
  );
  return { status, signal, stdout };
}

describe('ZenUML parser on half-typed source', () => {
  it.each(HALF_TYPED)('returns a syntax error for %j instead of running out of memory', (code) => {
    expect(parseInChild(code)).toEqual({ status: 0, signal: null, stdout: 'false' });
  }, 30_000);
});
