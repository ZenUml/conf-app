/**
 * Compare scanned Mixpanel property sites with the names registered in
 * src/utils/analytics/types.ts and the frozen baseline of older exceptions.
 * Pure: the spec feeds it real scans and in-memory fixtures alike.
 */
import type { ScanResult } from "./scan";

export const TYPES_FILE = "src/utils/analytics/types.ts";
export const BASELINE_FILE = "src/utils/analytics/propertyRegistryBaseline.json";
export const RULE = "tests/unit/analyticsPropertyRegistry.spec.ts";

/**
 * Mixpanel's own envelope fields. The transport files build the import
 * payload, so they may set them; anywhere else they would overwrite
 * Mixpanel's values and are refused.
 */
export const TRANSPORT_KEYS = new Set(["token", "time", "distinct_id"]);
// src/sample-page-analytics.js: the sample-page Forge function's /import
// transport, the same shape as src/export.js.
export const TRANSPORT_FILES = new Set([
  "functions/service/mixpanelService.ts",
  "src/export.js",
  "src/sample-page-analytics.js",
  "src/features/liteWelcome/skipTelemetry.ts", // Cold iframe /track sendBeacon transport.
]);

export interface Baseline {
  /** Unregistered names sent before this check, by name: the files allowed to send them. */
  properties: Record<string, { files: string[]; reason: string }>;
  /** Computed keys (`[name]: v`, `out[key] = v`) allowed at these sites. */
  dynamic: Array<{ file: string; key: string; reason: string }>;
  /** Property expressions the scan cannot follow, allowed at these sites. */
  unresolved: Array<{ file: string; expression: string; reason: string }>;
}

export interface BaselineLimits {
  propertyFiles: number;
  dynamic: number;
  unresolved: number;
}

/** Allowed without registration, by rule. */
export function isException(name: string, file: string): boolean {
  if (name.startsWith("$")) return true; // Mixpanel reserved/default properties
  return TRANSPORT_KEYS.has(name) && TRANSPORT_FILES.has(file);
}

export function checkRegistry(
  scan: ScanResult,
  registered: Set<string>,
  baseline: Baseline,
  limits: BaselineLimits,
): string[] {
  const errors: string[] = [];

  // 1. Every sent name is registered, an exception, or baselined for that file.
  const usedBaseline = new Set<string>();
  for (const u of scan.uses) {
    if (registered.has(u.name) || isException(u.name, u.file)) continue;
    const entry = baseline.properties[u.name];
    if (entry?.files.includes(u.file)) {
      usedBaseline.add(`${u.name}\u0000${u.file}`);
      continue;
    }
    const where = `${u.file}:${u.line}${u.via ? ` via ${u.via}` : ""}`;
    errors.push(
      TRANSPORT_KEYS.has(u.name)
        ? `Mixpanel property \`${u.name}\` (${where}) is Mixpanel's own envelope field; only ${[...TRANSPORT_FILES].join(" and ")} may set it. Rename the property.`
        : `Mixpanel property \`${u.name}\` (${where}) is not registered in ${TYPES_FILE}. ` +
            `Add \`${u.name}?: <type>;\` to AnalyticsProperties with a comment saying what it carries` +
            (entry ? ` (the baseline allows it only in ${entry.files.join(", ")}, not in a new file).` : "."),
    );
  }

  // 2. Computed keys cannot be registered by name.
  const usedDynamic = new Set<string>();
  for (const d of scan.dynamic) {
    const key = `${d.file}\u0000${d.name}`;
    if (baseline.dynamic.some((b) => `${b.file}\u0000${b.key}` === key)) {
      usedDynamic.add(key);
      continue;
    }
    errors.push(
      `Computed Mixpanel property key \`${d.name}\` (${d.file}:${d.line}) cannot be checked against ${TYPES_FILE}. ` +
        `Write each property name literally and register it.`,
    );
  }

  // 3. Property expressions the scan cannot follow.
  const usedUnresolved = new Set<string>();
  for (const x of scan.unresolved) {
    const key = `${x.file}\u0000${x.expression}`;
    if (baseline.unresolved.some((b) => `${b.file}\u0000${b.expression}` === key)) {
      usedUnresolved.add(key);
      continue;
    }
    errors.push(
      `Mixpanel properties from \`${x.expression}\` (${x.file}:${x.line}) cannot be checked against ${TYPES_FILE}: ` +
        `the scan cannot see their names. Pass an object literal, a same-file const, or a function that returns one.`,
    );
  }

  // 4. The baseline only shrinks: stale entries must go, and it may not grow.
  for (const [name, entry] of Object.entries(baseline.properties)) {
    for (const file of entry.files) {
      if (!usedBaseline.has(`${name}\u0000${file}`)) {
        errors.push(
          registered.has(name)
            ? `Baseline entry \`${name}\` is now registered in ${TYPES_FILE}; remove it from ${BASELINE_FILE}.`
            : `Baseline entry \`${name}\` in ${file} is no longer sent from that file; remove it from ${BASELINE_FILE}.`,
        );
      }
    }
  }
  for (const b of baseline.dynamic) {
    if (!usedDynamic.has(`${b.file}\u0000${b.key}`)) {
      errors.push(`Baseline dynamic key \`${b.key}\` in ${b.file} is gone; remove it from ${BASELINE_FILE}.`);
    }
  }
  for (const b of baseline.unresolved) {
    if (!usedUnresolved.has(`${b.file}\u0000${b.expression}`)) {
      errors.push(`Baseline unresolved \`${b.expression}\` in ${b.file} is gone; remove it from ${BASELINE_FILE}.`);
    }
  }
  const propertyFiles = Object.values(baseline.properties).reduce((n, e) => n + e.files.length, 0);
  const sizes: Array<[keyof BaselineLimits, number]> = [
    ["propertyFiles", propertyFiles],
    ["dynamic", baseline.dynamic.length],
    ["unresolved", baseline.unresolved.length],
  ];
  for (const [k, n] of sizes) {
    if (n > limits[k]) {
      errors.push(
        `${BASELINE_FILE} grew: ${k} has ${n} entries, limit ${limits[k]}. ` +
          `Register new properties in ${TYPES_FILE} instead of adding them to the baseline.`,
      );
    } else if (n < limits[k]) {
      errors.push(`${BASELINE_FILE} shrank: ${k} has ${n} entries; lower BASELINE_LIMITS.${k} in ${RULE} to ${n}.`);
    }
  }
  return errors;
}
