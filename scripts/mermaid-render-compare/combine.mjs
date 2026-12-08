#!/usr/bin/env node
// Side-by-side summary of several analyze.mjs runs that share one parent
// directory, e.g. "baseline vs new default config" and "baseline vs new with a
// config override".
//
// usage: node scripts/mermaid-render-compare/combine.mjs --out <parent dir> <run dir> <run dir> ...
//        (run dirs relative to --out, each holding the summary.json analyze.mjs wrote)
import fs from 'node:fs';
import path from 'node:path';
import { writeCombined } from './lib/gallery.mjs';

const args = process.argv.slice(2);
const i = args.indexOf('--out');
if (i < 0 || args.length < 3) {
  console.error('usage: combine.mjs --out <parent dir> <run dir> [<run dir> ...]');
  process.exit(2);
}
const out = args[i + 1];
const dirs = args.filter((_, j) => j !== i && j !== i + 1);
const runs = dirs.map((d) => ({ dir: d, ...JSON.parse(fs.readFileSync(path.join(out, d, 'summary.json'), 'utf8')) }));
writeCombined(out, runs);
console.log('wrote', path.join(out, 'index.html'));
