// The HTTP status and Atlassian trace id of a Confluence REST response.
// forgeRequest returns the parsed JSON body whatever the status, so callers
// lose both; they matter when we have to ask Atlassian what refused a save
// (a trace id lets ECOHELP find the request). Kept as a non-enumerable
// property so the body serialises exactly as before. No user content.

export interface ResponseMeta {
  http_status?: number;
  trace_id?: string;
  /** Which header carried the trace id. */
  trace_header?: string;
}

/** Checked in order; the first non-empty one wins. */
export const TRACE_HEADERS = ['atl-traceid', 'x-trace-id', 'atl-request-id', 'x-arequestid', 'x-b3-traceid'] as const;

const META = Symbol.for('zenuml.responseMeta');

export function readResponseMeta(status: number | undefined, headers: { get(name: string): string | null } | undefined): ResponseMeta {
  const meta: ResponseMeta = {};
  if (typeof status === 'number') meta.http_status = status;
  for (const name of TRACE_HEADERS) {
    const value = headers?.get(name);
    if (value) {
      meta.trace_id = value.slice(0, 128);
      meta.trace_header = name;
      break;
    }
  }
  return meta;
}

export function withResponseMeta<T>(body: T, meta: ResponseMeta): T {
  if (body && typeof body === 'object') {
    try {
      Object.defineProperty(body, META, { value: meta, enumerable: false, configurable: true });
    } catch { /* frozen */ }
  }
  return body;
}

export function responseMetaOf(body: unknown): ResponseMeta | undefined {
  if (!body || typeof body !== 'object') return undefined;
  return (body as any)[META];
}
