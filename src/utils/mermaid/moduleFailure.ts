/**
 * Describes a failed Mermaid module for `viewer_load_failed`: a fixed reason
 * with the module's file name, and how the browser recorded its download.
 *
 * The browser's own message carries the full module URL. That URL holds the
 * Forge context segment, and it is so long that Mixpanel cut off the file name
 * at the end. Nothing from the URL or the message is sent except the file name.
 *
 * What the timing fields can and cannot say (measured in Firefox 161 and
 * Chromium 147, 2026-12-25): `zero` means the browser recorded an empty module.
 * It does not say why. A download that was cut off before its body and a file
 * that is really empty give the same values, on HTTP/1.1 and on HTTP/2.
 */
import type { AnalyticsProperties, MermaidModuleTiming } from '@/utils/analytics/types';

type ModuleFailure = Pick<
  AnalyticsProperties,
  | 'failure_reason'
  | 'mermaid_module_file'
  | 'mermaid_module_timing'
  | 'mermaid_module_latest_timing'
  | 'mermaid_module_entry_count'
  | 'mermaid_module_protocol'
  | 'mermaid_module_decoded_bytes'
  | 'mermaid_module_transfer_bytes'
  | 'mermaid_module_http_status'
>;

type Timing = Partial<Pick<
  PerformanceResourceTiming,
  'name' | 'nextHopProtocol' | 'decodedBodySize' | 'encodedBodySize' | 'transferSize' | 'responseStatus'
>>;

/**
 * Below this size a module is incomplete: the smallest one Mermaid ships is 153
 * bytes. Firefox gives the received byte count, not 0, for a compressed file
 * that was cut off before anything could be decompressed.
 */
export const INCOMPLETE_BYTES = 100;

// The start of each browser message, and the fixed text that replaces it.
// last-hours-watch/scripts/check.py groups events by these texts.
const REASONS: [RegExp, string][] = [
  [/^(?:The requested module '[^']*' (?:doesn't|does not) provide an export named|Importing binding name '[^']*' is not found)/,
    'Mermaid requested module lacks an export'],
  [/^(?:error loading dynamically imported module|Failed to fetch dynamically imported module|Importing a module script failed|Cannot load script due to integrity mismatch)/,
    'Mermaid dynamically imported module failed to load'],
  [/^mermaid module at \S+ has no initialize\(\)/, 'Mermaid module has no initialize()'],
  // `O` is the minified name of the layout module in Mermaid's own code.
  [/^\w{1,3}\.render is not a function/, 'Mermaid layout module has no render()'],
];

const VENDOR = /\/vendor\/mermaid(?:-retry)?\//;
const PROTOCOLS = ['http/1.0', 'http/1.1', 'h2', 'h3'] as const;

/** The file name at the end of a script URL, if it looks like one of our build files. */
function fileName(url: string): string | undefined {
  return /\/([\w.-]+\.m?js)$/.exec(url)?.[1];
}

function readTimings(): Timing[] {
  try {
    return performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  } catch {
    return [];
  }
}

function timingOf(entry: Timing): 'unreadable' | 'zero' | 'nonzero' {
  if (typeof entry.decodedBodySize !== 'number') return 'unreadable';
  if (entry.decodedBodySize > 0) return 'nonzero';
  // A redirected or cross-origin request reads as zeros with no protocol. That
  // is "not disclosed", not a measured size.
  return entry.nextHopProtocol ? 'zero' : 'unreadable';
}

function isIncomplete(entry: Timing): boolean {
  return timingOf(entry) === 'zero'
    || (timingOf(entry) === 'nonzero' && entry.decodedBodySize! < INCOMPLETE_BYTES)
    || (entry.responseStatus ?? 0) >= 400;
}

/** The module to report: the one the message names, unless the timings point to another. */
function findModule(named: string | undefined, byFile: Map<string, Timing[]>, isExact: boolean): string | undefined {
  if (named && (isExact || byFile.get(named)?.some(isIncomplete))) return named;
  const vendor = [...byFile].filter(([, entries]) => VENDOR.test(entries[0].name!));
  // The last entry decides: a module that recovered on retry is not the suspect.
  const suspect = vendor.find(([, entries]) => isIncomplete(entries.at(-1)!))
    ?? (vendor.some(([, entries]) => timingOf(entries.at(-1)!) !== 'unreadable')
      ? vendor.find(([, entries]) => timingOf(entries.at(-1)!) === 'unreadable')
      : undefined);
  return suspect?.[0] ?? named;
}

/**
 * Whether trying again with other modules could help. A failed import is a
 * TypeError in every engine, whatever it says; a module accepted incomplete
 * shows as one of REASONS. Mermaid's syntax errors are neither.
 */
export function isModuleLoadFailure(error: unknown): boolean {
  return error instanceof TypeError
    || (error instanceof Error && REASONS.some(([pattern]) => pattern.test(error.message)));
}

/** Null when `error` is not a module failure; the caller then reports it unchanged. */
export function describeMermaidModuleFailure(error: unknown): ModuleFailure | null {
  const message = error instanceof Error ? error.message : '';
  const reason = REASONS.find(([pattern]) => pattern.test(message))?.[1];
  if (!reason) return null;

  const url = /https?:\/\/[^\s']+/.exec(message)?.[0];
  const named = url && fileName(url);
  const byFile = new Map<string, Timing[]>();
  for (const entry of readTimings()) {
    const file = fileName(entry.name ?? '');
    if (file) byFile.set(file, [...(byFile.get(file) ?? []), entry]);
  }
  // Chromium names the importing module when a module below it fails to load.
  // Every other message names the broken module itself, or none.
  const isExact = !message.startsWith('Failed to fetch') || !VENDOR.test(url ?? '');
  const file = findModule(named || undefined, byFile, isExact);
  if (!file) return { failure_reason: `${reason}: unidentified`, mermaid_module_timing: 'not_identified' };

  const base = { failure_reason: `${reason}: ${file}`, mermaid_module_file: file };
  const entries = byFile.get(file) ?? [];
  if (!entries.length) return { ...base, mermaid_module_timing: 'no_entry', mermaid_module_entry_count: 0 };

  // Report the attempt that failed. A later, complete download must not hide it.
  const failed = entries.find(isIncomplete) ?? entries[0];
  const timing: MermaidModuleTiming = timingOf(failed);
  const protocol = failed.nextHopProtocol
    ? PROTOCOLS.find((known) => known === failed.nextHopProtocol) ?? 'other'
    : undefined;
  return {
    ...base,
    mermaid_module_timing: timing,
    mermaid_module_entry_count: entries.length,
    ...(entries.length > 1 ? { mermaid_module_latest_timing: timingOf(entries.at(-1)!) } : {}),
    ...(protocol ? { mermaid_module_protocol: protocol } : {}),
    ...(timing !== 'unreadable' ? { mermaid_module_decoded_bytes: failed.decodedBodySize } : {}),
    ...(timing !== 'unreadable' && typeof failed.transferSize === 'number'
      ? { mermaid_module_transfer_bytes: failed.transferSize } : {}),
    // 0 is the browser's "no status", so it is left out like an unsupported one.
    ...(failed.responseStatus ? { mermaid_module_http_status: failed.responseStatus } : {}),
  };
}
