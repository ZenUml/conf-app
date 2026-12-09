import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';

// PR validation holds `conf-app-pr-slot`, the one lock on the shared PR slot.
// GitHub allows at most 100 pending runs per concurrency group; past that every
// new run fails at once (2026-12-08 23:34Z). A label update that the gate ignores
// must not take a place in that queue, and every run the gate lets through must.
const workflow = yaml.load(readFileSync(new URL('../../.github/workflows/pr-validation.yml', import.meta.url), 'utf8'));

// Enough of the GitHub expression language for these two expressions.
function evaluate(expression, context) {
  if (!/^\s*\$\{\{[\s\S]*\}\}\s*$/.test(expression)) return expression;
  const body = expression.trim().replace(/^\$\{\{/, '').replace(/\}\}$/, '');
  const js = body
    .replace(/\b(github|inputs)\.[A-Za-z_][\w.-]*/g, path => `get(${JSON.stringify(path)})`)
    .replace(/==/g, '===').replace(/!===/g, '!==');
  const get = path => path.split('.').reduce((value, key) => (value == null ? null : value[key] ?? null), context);
  const format = (template, ...args) => template.replace(/\{(\d+)\}/g, (_, index) => String(args[index]));
  return new Function('get', 'format', `return (${js});`)(get, format);
}

const pr = (action, label) => ({ github: { event_name: 'pull_request', run_id: 4242, event: { action, ...(label ? { label: { name: label } } : {}) } } });
const cases = [
  ['opened', pr('opened')],
  ['synchronize', pr('synchronize')],
  ['reopened', pr('reopened')],
  ['ready_for_review', pr('ready_for_review')],
  ['labeled test:run', pr('labeled', 'test:run')],
  ['labeled test:selected', pr('labeled', 'test:selected')],
  ['labeled feature:editing', pr('labeled', 'feature:editing')],
  ['workflow_dispatch', { github: { event_name: 'workflow_dispatch', run_id: 4242, event: { inputs: { 'pr-number': '7' } } }, inputs: { 'pr-number': '7' } }],
];

test('a run the gate lets through queues on the PR slot; an ignored label update gets a group of its own', () => {
  const group = workflow.concurrency.group;
  const gate = workflow.jobs.gate.if;
  for (const [name, context] of cases) {
    const runs = evaluate(gate, context);
    const actual = evaluate(group, context);
    if (runs) assert.equal(actual, 'conf-app-pr-slot', name);
    else assert.equal(actual, 'conf-app-pr-noop-4242', name);
  }
});

test('the truth table matches the events seen on 2026-12-08', () => {
  const group = workflow.concurrency.group;
  assert.deepEqual(Object.fromEntries(cases.map(([name, context]) => [name, evaluate(group, context)])), {
    opened: 'conf-app-pr-slot',
    synchronize: 'conf-app-pr-slot',
    reopened: 'conf-app-pr-slot',
    ready_for_review: 'conf-app-pr-slot',
    'labeled test:run': 'conf-app-pr-slot',
    'labeled test:selected': 'conf-app-pr-noop-4242',
    'labeled feature:editing': 'conf-app-pr-noop-4242',
    workflow_dispatch: 'conf-app-pr-slot',
  });
});

test('the slot keeps its queue semantics', () => {
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
  assert.equal(workflow.concurrency.queue, 'max');
});
