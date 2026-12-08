import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPrBody } from './pr-body-sections.mjs';

test('passes with a filled Persisted data changes section', () => {
  assert.deepEqual(checkPrBody('## Summary\nx\n\n## Persisted data changes\n\nNone.\n\n## Test plan\n- y'), []);
});

test('fails when the section is missing', () => {
  assert.equal(checkPrBody('## Summary\nx').length, 1);
});

test('fails when the section is empty or only holds the template comment', () => {
  assert.equal(checkPrBody('## Persisted data changes\n<!-- fill me -->\n\n## Test plan\nz').length, 1);
  assert.equal(checkPrBody('## Persisted data changes\n').length, 1);
});

test('accepts an H3 heading and the last section of the body', () => {
  assert.deepEqual(checkPrBody('### Persisted data changes\nD1: new column, backfill not needed, revert safe.'), []);
});

test('bots are exempt; an empty body from a person fails', () => {
  assert.deepEqual(checkPrBody('', 'dependabot[bot]'), []);
  assert.equal(checkPrBody(undefined, 'someone').length, 1);
});
