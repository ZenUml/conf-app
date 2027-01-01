// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it } from 'vitest';
import { BYLINE_LINKS_PREFIX, parseBylineLinksEntry } from '../functions/service/bylineLinks';
import { KEY_PREFIX, main, TARGETS } from './byline-links.mjs';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const SITE = '00000000-0000-4000-8000-00000000000a';
const KEY = `byline-links:${SITE}`;
const SET = ['set', '--env', 'staging', '--cloud-id', SITE, '--state', 'hidden', '--by', 'support', '--ref', 'TICKET-1'];
const read = (file) => readFileSync(resolve(import.meta.dirname, '..', file), 'utf8');
const without = (name) => SET.filter((_, i) => SET[i] !== name && SET[i - 1] !== name);

let db; let kv; let calls; let failing; let output;
const run = (args) => {
  calls.push(args);
  const command = args.slice(0, 3).join(' ');
  if (failing && command.startsWith(failing)) return { ok: false, stdout: '', stderr: 'refused' };
  let out = '';
  if (args[0] === 'd1') out = JSON.stringify([{ results: db.prepare(args.at(-1)).all() }]);
  else if (command === 'kv key put') kv.set(args.at(-2), args.at(-1));
  else if (command === 'kv key get') out = kv.get(args.at(-1));
  else out = JSON.stringify([...kv.keys()].filter((name) => name.startsWith(args.at(-1))).map((name) => ({ name })));
  return { ok: true, stdout: out, stderr: '' };
};
const cli = (argv, now = '2027-01-01T00:00:00.000Z') => {
  output = [];
  return main(argv, { run, now: () => new Date(now), log: (line) => output.push(line) });
};
const rows = () => db.prepare('SELECT cloudId, step, state, setBy, ref, setAt, source FROM BylineLinksLog').all().map((r) => ({ ...r }));

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(read('functions/migrations/0056_byline_links_log.sql'));
  kv = new Map(); calls = []; failing = '';
});

describe('byline-links set', () => {
  it('previews by default and writes nothing', () => {
    cli(SET);
    expect(calls).toEqual([]);
    expect(output.join('\n')).toContain('Dry run');
    expect(output.join('\n')).toContain(KEY);
  });

  it('writes the record and an entry that the backend accepts', () => {
    cli([...SET.with(4, SITE.toUpperCase()), '--apply']);
    expect(rows()).toEqual([{ cloudId: SITE, step: 'configured', state: 'hidden', setBy: 'support', ref: 'TICKET-1', setAt: '2027-01-01T00:00:00.000Z', source: 'cli' }]);
    expect(KEY_PREFIX).toBe(BYLINE_LINKS_PREFIX);
    expect(parseBylineLinksEntry(kv.get(KEY))).toEqual({ state: 'hidden', by: 'support', at: '2027-01-01T00:00:00.000Z', ref: 'TICKET-1' });
  });

  it.each(['--env', '--cloud-id', '--state', '--by', '--ref'])('refuses to run without %s', (name) => {
    expect(() => cli([...without(name), '--apply'])).toThrow(name);
    expect(calls).toEqual([]);
  });

  it.each([['--env', 'prod'], ['--env', 'toString'], ['--cloud-id', 'example.atlassian.net'], ['--state', 'off'], ['--ref', "x'); DROP TABLE BylineLinksLog; --"], ['--by', ' ']])(
    'refuses %s %s', (name, value) => {
      expect(() => cli([...without(name), `${name}=${value}`, '--apply'])).toThrow(name);
      expect(calls).toEqual([]);
    });

  it('leaves the list alone when D1 refuses the record', () => {
    failing = 'd1 execute';
    expect(() => cli([...SET, '--apply'])).toThrow('list was not changed');
    expect(kv.size).toBe(0);
  });

  it('says so when only the record was written', () => {
    failing = 'kv key put';
    expect(() => cli([...SET, '--apply'])).toThrow('Run the same command again');
  });
});

describe('byline-links status', () => {
  const STATUS = ['status', '--env', 'staging', '--cloud-id', SITE];

  it('tells a list entry from one in effect', () => {
    cli(STATUS);
    expect(output[0]).toContain('none');
    cli([...SET, '--apply']);
    cli(STATUS);
    expect(output[1]).toContain('Not in effect yet');
    db.exec("INSERT INTO BylineLinksLog (cloudId, step, state, setBy, ref, setAt, source) SELECT cloudId, 'applied', state, setBy, ref, setAt, 'page_updated' FROM BylineLinksLog");
    cli(STATUS);
    expect(output[1]).toContain('In effect since');
    cli([...SET.with(6, 'shown'), '--apply'], '2027-01-02T00:00:00.000Z');
    cli(STATUS);
    expect(output[1]).toContain('Not in effect yet');
  });
});

it.each(Object.entries(TARGETS))('writes the namespace that the %s backend reads', (_env, { config, namespace }) => {
  const production = read(config).split(/\n(?=\[)/).filter((part) => /^\[\[ *env\.production\.kv_namespaces/.test(part));
  expect(production.find((part) => part.includes('"KV_FEATURE_FLAGS"'))).toContain(`"${namespace}"`);
});
