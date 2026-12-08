// The install sample page (src/sample-page.js) creates its diagrams with
// `samplePageId` set to the page they were created on. Those diagrams do not
// count toward the Lite per-space quota. A copy on another page keeps the
// field but has a different pageId, so it counts; a diagram the user creates
// on the sample page has no field, so it counts too.
// Shared by the daily snapshot and the client MacroMetrics collector: keep a
// single definition so the two counts cannot drift apart.
export function isSamplePageDiagram(body: unknown, pageId: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const samplePageId = (body as { samplePageId?: unknown }).samplePageId;
  if (samplePageId === undefined || samplePageId === null || samplePageId === '') return false;
  if (pageId === undefined || pageId === null || pageId === '') return false;
  return String(samplePageId) === String(pageId);
}

// Same check on a raw custom-content body string (`body.raw.value`).
export function isSamplePageDiagramRaw(rawBody: unknown, pageId: unknown): boolean {
  if (typeof rawBody !== 'string' || !rawBody.includes('samplePageId')) return false;
  try {
    return isSamplePageDiagram(JSON.parse(rawBody), pageId);
  } catch {
    return false;
  }
}
