import { UNPROVEN } from './targets.mjs';

/** Prints counts per table or store; those without data share one line. */
export function report({ refusals, counts, excluded, deleted, remaining, byDomain, notCounted = [] }, print = console.log) {
  const found = Object.entries(counts).filter(([, n]) => n > 0);
  for (const [name, n] of found) {
    print(`  ${name.padEnd(40)} ${String(n).padStart(7)}${remaining ? `   deleted ${deleted[name] ?? 0}, left ${remaining[name] ?? n}` : ''}`);
  }
  print(`  ${found.reduce((sum, [, n]) => sum + n, 0)} rows and objects; ${Object.keys(counts).length - found.length} other places have none`);
  if (excluded?.diagrams > 0) {
    print(`  EXCLUDED ${excluded.diagrams} diagrams and ${excluded.versions} versions: ownership not proven. They stay, and the site is not finished.`);
    for (const [code, { diagrams, versions }] of Object.entries(excluded.reasons)) print(`    ${code}: ${diagrams} diagrams, ${versions} versions; ${UNPROVEN[code]}`);
  }
  for (const [domain, places] of Object.entries(byDomain)) {
    const list = Object.entries(places).map(([name, n]) => `${name} ${n}`).join(', ');
    if (list) print(`  NOT DELETED, found only by the domain ${domain}: ${list}. A person must check whose data it is.`);
  }
  if (notCounted.length > 0) print(`  NOT COUNTED (no access to KV and R2): ${notCounted.join(', ')}`);
  for (const { code, message } of refusals) print(`  REFUSED ${code}: ${message}`);
}

/** Prints a daily run. It names sites, so the output stays on this computer. */
export function reportDaily({ due, waiting, nextDue, sites, ok, stopped }, print = console.log) {
  print(`Due: ${due.length}. Uninstalled and not due yet: ${waiting}${nextDue ? `, the next on ${new Date(nextDue).toISOString().slice(0, 10)}` : ''}.`);
  if (stopped) print(`STOPPED: ${stopped} Nothing was deleted.`);
  for (const { cloudId, error, ...site } of sites) {
    print(cloudId);
    if (error) print(`  FAILED: ${error}`);
    else report(site, print);
  }
  const done = sites.filter(({ remaining }) => remaining && Object.values(remaining).every((n) => n === 0)).length;
  print(`Deleted: ${done}. Due and not deleted: ${due.length - done}. ${ok ? 'OK' : 'A person must look at this.'}`);
}
