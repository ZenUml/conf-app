#!/usr/bin/env node
// Type-check ratchet for the root tsconfig.json (src/, tests/, .storybook/).
//
// The frontend carries type errors that predate any type-check gate (#964).
// A hard zero would block every PR, so this script compares the error count of
// each file with a committed baseline instead:
//
//   - a file whose count rises above its baseline fails the check;
//   - a file that is not in the baseline fails the check if it has any error;
//   - a file whose count falls is reported, so the fix can lower the baseline.
//
// The baseline is per file, not one total, so two PRs that fix different files
// do not conflict, and a PR is only blamed for the files it makes worse.
//
// Usage:
//   node scripts/ci/typecheck-ratchet.mjs check            run vue-tsc, compare
//   node scripts/ci/typecheck-ratchet.mjs update           run vue-tsc, rewrite the baseline
//   node scripts/ci/typecheck-ratchet.mjs check --input F  compare saved vue-tsc output in F
//
// Options for another project (defaults are the root frontend project):
//   --project tsconfig.functions.json
//   --baseline scripts/ci/typecheck-baseline.functions.json
//   --compiler tsc                  (vue-tsc or tsc)

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const BASELINE_PATH = path.join(ROOT, 'scripts/ci/typecheck-baseline.json');
export const DEFAULTS = {
  project: 'tsconfig.json',
  baseline: 'scripts/ci/typecheck-baseline.json',
  compiler: 'vue-tsc',
};
const COMPILERS = new Set(['vue-tsc', 'tsc']);

/** Parse `<command> [--project P] [--baseline B] [--compiler C] [--input F]`. */
export function parseArgs(argv) {
  const [command = 'check', ...rest] = argv;
  const options = { ...DEFAULTS, command, input: null };
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    const key = { '--project': 'project', '--baseline': 'baseline', '--compiler': 'compiler', '--input': 'input' }[flag];
    if (!key || value === undefined) throw new Error(`Unknown or incomplete option "${flag}"`);
    options[key] = value;
  }
  if (!COMPILERS.has(options.compiler)) throw new Error(`Unsupported compiler "${options.compiler}"`);
  return options;
}

const ERROR_LINE = /^(.+?)\(\d+,\d+\): error TS\d+:/;

/** Count `error TSxxxx` lines per file in tsc / vue-tsc output (`--pretty false`). */
export function countErrorsByFile(output) {
  const counts = {};
  for (const line of output.split(/\r?\n/)) {
    const match = ERROR_LINE.exec(line);
    if (!match) continue;
    const file = match[1].replaceAll('\\', '/');
    counts[file] = (counts[file] ?? 0) + 1;
  }
  return counts;
}

const CONFIG_FILE_ERROR = /^(.+\.json)\(\d+,\d+\): error (TS\d+):/;
const GLOBAL_ERROR = /^error (TS\d+):/;

/**
 * Why this compiler output cannot be compared or saved, or null when it can.
 * A broken tsconfig makes tsc report a config diagnostic (against the .json file)
 * or a global one (no file) instead of checking the sources, so its per-file
 * counts would wrongly read as "almost no errors".
 */
export function unusableOutputReason(output) {
  for (const line of output.split(/\r?\n/)) {
    const config = CONFIG_FILE_ERROR.exec(line);
    if (config) return `${config[2]} in ${config[1]}: ${line}`;
    const global = GLOBAL_ERROR.exec(line);
    if (global) return `${global[1]} (no file): ${line}`;
  }
  return null;
}

/**
 * Compare current per-file counts with the baseline.
 * Returns the files that got worse (regressions) and the files that improved.
 */
export function compareWithBaseline(current, baseline) {
  const regressions = [];
  const improvements = [];
  for (const [file, count] of Object.entries(current)) {
    const allowed = baseline[file] ?? 0;
    if (count > allowed) regressions.push({ file, baseline: allowed, current: count });
  }
  for (const [file, allowed] of Object.entries(baseline)) {
    const count = current[file] ?? 0;
    if (count < allowed) improvements.push({ file, baseline: allowed, current: count });
  }
  regressions.sort((a, b) => a.file.localeCompare(b.file));
  improvements.sort((a, b) => a.file.localeCompare(b.file));
  return { regressions, improvements };
}

export function total(counts) {
  return Object.values(counts).reduce((sum, n) => sum + n, 0);
}

/** Baseline JSON with sorted keys, so diffs stay one line per changed file. */
export function serializeBaseline(counts) {
  const sorted = Object.fromEntries(
    Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)),
  );
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

function runTypecheck({ compiler, project }) {
  const result = spawnSync(
    'pnpm',
    ['exec', compiler, '--noEmit', '-p', project, '--pretty', 'false'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  // vue-tsc exits 2 when it reports type errors; any other non-zero status,
  // or a non-zero status with no parsable errors, means it did not run.
  if (result.status !== 0 && Object.keys(countErrorsByFile(output)).length === 0) {
    process.stderr.write(output);
    throw new Error(`${compiler} failed with exit code ${result.status} and reported no type errors`);
  }
  return output;
}

function main(argv) {
  const options = parseArgs(argv);
  const { command } = options;
  const baselinePath = path.resolve(ROOT, options.baseline);
  const output = options.input ? readFileSync(options.input, 'utf8') : runTypecheck(options);
  const unusable = unusableOutputReason(output);
  if (unusable) {
    console.error(`The compiler reported a configuration error, so its output says nothing about the sources:\n  ${unusable}\nFix the tsconfig first; the baseline was not read or written.`);
    return 2;
  }
  const current = countErrorsByFile(output);

  if (command === 'update') {
    writeFileSync(baselinePath, serializeBaseline(current));
    console.log(
      `Wrote ${path.relative(ROOT, baselinePath)}: ${total(current)} errors in ${Object.keys(current).length} files.`,
    );
    return 0;
  }

  if (command !== 'check') {
    console.error(`Unknown command "${command}". Use "check" or "update".`);
    return 2;
  }

  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const updateCommand = options.project === DEFAULTS.project ? 'pnpm typecheck:baseline' : 'pnpm typecheck:functions:baseline';
  const listCommand = options.project === DEFAULTS.project ? 'pnpm typecheck' : 'pnpm typecheck:functions';
  const { regressions, improvements } = compareWithBaseline(current, baseline);
  console.log(`Type errors: ${total(current)} now, ${total(baseline)} in the baseline.`);

  if (improvements.length > 0) {
    console.log(`\n${improvements.length} file(s) have fewer errors than the baseline:`);
    for (const { file, baseline: b, current: c } of improvements) console.log(`  ${file}: ${b} -> ${c}`);
    console.log(`Run \`${updateCommand}\` and commit ${options.baseline} to lock the gain in.`);
  }

  if (regressions.length > 0) {
    console.log(`\n${regressions.length} file(s) have more type errors than the baseline allows:`);
    for (const { file, baseline: b, current: c } of regressions) {
      console.log(`  ${file}: ${b} -> ${c}`);
      if (process.env.GITHUB_ACTIONS) {
        console.log(`::error file=${file}::Type errors rose from ${b} to ${c}; run ${listCommand} to see them.`);
      }
    }
    console.log(`\nFix the new errors. Run \`${listCommand}\` to list them.`);
    return 1;
  }

  console.log('No file has more type errors than the baseline.');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
