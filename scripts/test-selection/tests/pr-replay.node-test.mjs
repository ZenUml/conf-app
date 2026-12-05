import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compareReplay, replaySelection } from '../pr-replay.mjs';

test('a candidate that selects the same or more tests passes the replay', () => {
  const trusted = [{ pr: 1, tests: ['a', 'b'] }, { pr: 2, tests: ['smoke'] }];
  const candidate = [{ pr: 1, tests: ['a', 'b', 'c'] }, { pr: 2, tests: ['smoke'] }];
  assert.deepEqual(compareReplay(trusted, candidate, ['a', 'b', 'c', 'smoke']), []);
});

test('a narrowing fails the replay; a test absent from the candidate inventory is ignored', () => {
  const trusted = [{ pr: 1, tests: ['a', 'b', 'gone'] }];
  assert.deepEqual(compareReplay(trusted, [{ pr: 1, tests: ['a', 'b'] }], ['a', 'b']), []);
  assert.deepEqual(compareReplay(trusted, [{ pr: 1, tests: ['a'] }], ['a', 'b']), [{ pr: 1, missing: ['b'] }]);
  assert.deepEqual(compareReplay(trusted, [], ['a', 'b']), [{ pr: 1, missing: ['a', 'b'] }]);
});

test('the committed corpus replays through this checkout and always keeps smoke', async () => {
  const corpus = JSON.parse(readFileSync('scripts/test-selection/replay-corpus.json', 'utf8'));
  assert.ok(corpus.entries.length >= 10);
  const { results, inventory, smoke } = await replaySelection(resolve('.'), corpus);
  assert.equal(results.length, corpus.entries.length);
  assert.ok(inventory.length > 0 && smoke.length > 0);
  for (const result of results) {
    assert.equal(result.error, undefined, `PR ${result.pr}`);
    assert.ok(result.tests.some(id => smoke.includes(id)), `PR ${result.pr}`);
  }
  // Replaying the same code twice is an exact match.
  const again = await replaySelection(resolve('.'), corpus);
  assert.deepEqual(compareReplay(results, again.results, again.inventory), []);
});
