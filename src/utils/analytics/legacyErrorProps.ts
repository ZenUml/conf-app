/**
 * Property builders for legacy `trackEvent()` error events, shared by the
 * editor entry points so each event has one shape. Names and value types
 * follow docs/analytics/property-naming.md.
 */

/**
 * `{ http_status }` when the error carries a numeric HTTP status, else `{}`.
 *
 * Rule N8: a property has one value type, so a missing status is omitted
 * instead of being sent as the string `'unknown'`.
 */
export function httpStatusProp(error: unknown): { http_status?: number } {
  const e = error as { status?: unknown; statusCode?: unknown; xhr?: { status?: unknown } } | null | undefined;
  for (const candidate of [e?.status, e?.statusCode, e?.xhr?.status]) {
    const status = typeof candidate === 'string' && candidate.trim() !== '' ? Number(candidate) : candidate;
    if (typeof status === 'number' && Number.isInteger(status) && status > 0) return { http_status: status };
  }
  return {};
}

/** The truncated message every `save_failed`-family event carries. */
export function errorMessageOf(error: unknown): string {
  return String((error as { message?: unknown } | null | undefined)?.message || error).substring(0, 500);
}

export interface ViewSubmitFailedInput {
  error: unknown;
  macroType: string;
  /** The custom content the editor just saved (sequence, graph, openapi). */
  newCustomContentId?: string;
  /** The custom content the embed picker selected. */
  selectedCustomContentId?: string | number;
  /** Whether the macro config still needed its customContentId written back (G10: a real boolean). */
  writebackRequired?: boolean;
}

/** Properties of `view_submit_failed`: the save succeeded but `view.submit()` / `view.close()` threw. */
export function viewSubmitFailedProps(input: ViewSubmitFailedInput): Record<string, string | boolean> {
  return {
    error_message: errorMessageOf(input.error),
    ...(input.newCustomContentId !== undefined && { new_custom_content_id: input.newCustomContentId }),
    ...(input.selectedCustomContentId !== undefined && { selected_custom_content_id: String(input.selectedCustomContentId) }),
    ...(input.writebackRequired !== undefined && { writeback_required: input.writebackRequired }),
    macro_type: input.macroType,
  };
}
