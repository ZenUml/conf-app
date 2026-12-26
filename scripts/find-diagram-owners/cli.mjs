#!/usr/bin/env node
/** Prints the plan for a local SQLite file, which it opens read-only. With an earlier plan, prints what changed and why. */
import { readFileSync } from 'node:fs';
import { comparePlans, makePlan } from './plan.mjs';
import { openReadOnly, readInput } from './queries.mjs';

const [file, previous, ...rest] = process.argv.slice(2);
if (!file || rest.length > 0) {
  console.error('Usage: cli.mjs <SQLite file> [<earlier plan.json>]');
  process.exitCode = 1;
} else {
  const plan = makePlan(readInput(openReadOnly(file)));
  console.log(JSON.stringify(previous ? comparePlans(JSON.parse(readFileSync(previous, 'utf8')), plan) : plan, null, 2));
}
