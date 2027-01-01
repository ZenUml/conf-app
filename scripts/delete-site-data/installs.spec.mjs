// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readInstallHistory } from './installs.mjs';

const LITE = '8ad26115-211f-4216-971b-0540f606303d';
let directory;
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'installs-spec-')); });
afterEach(() => rmSync(directory, { recursive: true }));

const row = (n) => ({ id: `installation-${n}`, environment: 'production', site: `example-${n}.atlassian.net` });
const complete = (total_count, rows) => {
  writeFileSync(join(directory, 'lite-2027-01-01.json'), JSON.stringify({ app_id: LITE, read_status: 'ok', queried_at: '2027-01-01T00:00:00Z', total_count, rows }));
  return readInstallHistory(directory).lite.map((list) => list.complete);
};

it.each([
  ['every installation once', 2, [row(1), row(2)], true],
  ['fewer rows than the total', 3, [row(1), row(2)], false],
  ['one installation twice, so another one is missing', 2, [row(1), row(1)], false],
  ['rows without an installation id', 1, [{ site: 'example-1.atlassian.net' }], false],
  ['a row that is null', 2, [row(1), null], false],
  ['a blank installation id', 1, [{ ...row(1), id: ' ' }], false],
  // Every product has installations. An empty list would prove that every site uninstalled.
  ['no installation at all', 0, [], false],
])('a list with %s', (_name, total, rows, expected) => {
  expect(complete(total, rows)).toEqual([expected]);
});

it('reads a compressed list like a plain one, and no other file', () => {
  const list = JSON.stringify({ app_id: LITE, read_status: 'ok', queried_at: '2027-01-02T00:00:00Z', total_count: 1, rows: [row(1)] });
  writeFileSync(join(directory, 'lite-20270102.json.gz'), gzipSync(list));
  writeFileSync(join(directory, 'lite-20270103.json.gz.tmp'), 'cut');
  expect(readInstallHistory(directory).lite).toEqual([{ at: Date.parse('2027-01-02T00:00:00Z'), complete: true, rows: [row(1)] }]);
});

it('leaves out a list without rows', () => {
  writeFileSync(join(directory, 'lite-1.json'), JSON.stringify({ app_id: LITE, read_status: 'ok', queried_at: '2027-01-02T00:00:00Z', total_count: 1 }));
  expect(readInstallHistory(directory).lite).toEqual([]);
});
