import { UNPROVEN } from './targets.mjs';

function reportWithoutSite({ diagrams, error } = {}, print) {
  if (error) print(`NOT COUNTED, diagrams without a recorded site: ${error}`);
  else if (diagrams > 0) print(`NOT HANDLED: ${diagrams} diagrams have no recorded site. This number is for all sites together. Any of them can belong to an uninstalled site; this tool does not delete them.`);
}

/** Prints counts per table or store; those without data share one line. */
export function report({ refusals, counts, excluded, excludedBackfilled, deleted, remaining, byDomain, notCounted = [], withoutSite }, print = console.log) {
  const found = Object.entries(counts).filter(([, n]) => n > 0);
  for (const [name, n] of found) {
    print(`  ${name.padEnd(40)} ${String(n).padStart(7)}${remaining ? `   deleted ${deleted[name] ?? 0}, left ${remaining[name] ?? n}` : ''}`);
  }
  print(`  ${found.reduce((sum, [, n]) => sum + n, 0)} rows and objects; ${Object.keys(counts).length - found.length} other places have none`);
  for (const [kept, kind] of [[excluded, ''], [excludedBackfilled, 'backfilled ']]) {
    if (!(kept?.diagrams > 0)) continue;
    print(`  EXCLUDED ${kept.diagrams} ${kind}diagrams and ${kept.versions} versions: ownership not proven. They stay, and the site is not finished.`);
    for (const [code, { diagrams, versions }] of Object.entries(kept.reasons)) print(`    ${code}: ${diagrams} diagrams, ${versions} versions; ${UNPROVEN[code]}`);
  }
  for (const [domain, places] of Object.entries(byDomain)) {
    const list = Object.entries(places).map(([name, n]) => `${name} ${n}`).join(', ');
    if (list) print(`  NOT DELETED, found only by the domain ${domain}: ${list}. A person must check whose data it is.`);
  }
  if (notCounted.length > 0) print(`  NOT COUNTED (no access to KV and R2): ${notCounted.join(', ')}`);
  for (const { code, message } of refusals) print(`  REFUSED ${code}: ${message}`);
  reportWithoutSite(withoutSite, (line) => print(`  ${line}`));
}

/** Prints a daily run. It names sites, so the output stays on this computer. */
export function reportDaily({ due, waiting, nextDue, sites, ok, stopped, withoutSite }, print = console.log) {
  print(`Due: ${due.length}. Uninstalled and not due yet: ${waiting}${nextDue ? `, the next on ${new Date(nextDue).toISOString().slice(0, 10)}` : ''}.`);
  if (stopped) print(`STOPPED: ${stopped} Nothing was deleted.`);
  for (const { cloudId, error, ...site } of sites) {
    print(cloudId);
    if (error) print(`  FAILED: ${error}`);
    else report(site, print);
  }
  reportWithoutSite(withoutSite, print);
  const done = sites.filter(({ remaining }) => remaining && Object.values(remaining).every((n) => n === 0)).length;
  print(`Deleted: ${done}. Due and not deleted: ${due.length - done}. ${ok ? 'OK' : 'A person must look at this.'}`);
}
