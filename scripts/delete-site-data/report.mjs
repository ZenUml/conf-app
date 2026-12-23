/** Prints counts per table or store; those without data share one line. */
export function report({ refusals, counts, deleted, remaining }, print = console.log) {
  const found = Object.entries(counts).filter(([, n]) => n > 0);
  for (const [name, n] of found) {
    print(`  ${name.padEnd(40)} ${String(n).padStart(7)}${remaining ? `   deleted ${deleted[name] ?? 0}, left ${remaining[name]}` : ''}`);
  }
  print(`  ${found.reduce((sum, [, n]) => sum + n, 0)} rows and objects; ${Object.keys(counts).length - found.length} other places have none`);
  for (const { code, message } of refusals) print(`  REFUSED ${code}: ${message}`);
}
