import api, { invokeRemote, route } from '@forge/api';
import { isEmpty, isEqual, omit } from 'lodash';

/**
 * Lite -> Full macro conversion executor (phase 1, vendor-operated queue).
 *
 * Runs as the FULL app's hourly scheduled function. Claims at most one
 * ConversionJob for this installation from the authenticated `connect`
 * Remote, converts the job's pages, reports a terminal status, and exits.
 * Installations with an empty queue cost one claim round-trip.
 *
 * Per page: read the ADF, find Lite ecosystem extension nodes, read the
 * referenced Lite diagrams from Confluence, create Full-owned custom content,
 * rewrite the extension nodes in place, and publish one new page version.
 *
 * - A page with unpublished edits is skipped: publishing can override them.
 * - A copy is filed under the app, so its body records who made the Lite diagram.
 * - A page that is archived, deleted or out of the app's reach is skipped, and
 *   so is a page that left the space the job is for.
 * - Confluence is the only diagram source. An app may read another app's
 *   custom content, but creates only its own types.
 * - Every copy records its Lite source (`liteSource`), so a retry reuses the
 *   copies an earlier attempt left on the page.
 *
 * v1 scope: sequence / mermaid / plantuml / openapi / graph. Embed macros and
 * unrecognised keys are counted as skips, never touched. Lite content is left
 * in place — no deletes.
 *
 * Design: docs/superpowers/specs/2026-08-11-lite-to-full-conversion.md
 */

export const LITE_APP_ID = '8ad26115-211f-4216-971b-0540f606303d';
export const FULL_CONTENT_TYPE_PREFIX = 'ac:com.zenuml.confluence-addon:';
const LITE_TITLE_INFIX = ' Lite';
const PAGE_BATCH_LIMIT = 25; // pages per invocation; larger jobs finish over several ticks
const CQL_PAGE_LIMIT = 100;

// ---------------------------------------------------------------------------
// Pure ADF helpers (unit-tested against a live lite-stg capture)
// ---------------------------------------------------------------------------

export interface AdfExtensionNode {
  type: string;
  attrs: {
    extensionType?: string;
    extensionKey?: string;
    text?: string;
    localId?: string;
    parameters?: {
      guestParams?: { customContentId?: string; [k: string]: unknown };
      extensionId?: string;
      extensionTitle?: string;
      forgeEnvironment?: string;
      localId?: string;
      [k: string]: unknown;
    };
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/** `<appId>/<envId>/static/<macroKey>` -> parts, or null when not ours. */
export function parseExtensionKey(
  extensionKey: string | undefined,
): { appId: string; environmentId: string; macroKey: string } | null {
  if (!extensionKey) return null;
  const m = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\/static\/([A-Za-z0-9-]+)$/.exec(extensionKey);
  if (!m) return null;
  return { appId: m[1], environmentId: m[2], macroKey: m[3] };
}

/** zenuml-sequence-macro-lite -> zenuml-sequence-macro; null when not convertible. */
export function mapLiteMacroKey(liteKey: string): string | null {
  if (!liteKey.startsWith('zenuml-') || !liteKey.endsWith('-lite')) return null;
  const fullKey = liteKey.slice(0, -'-lite'.length);
  // Embed macros reference other diagrams' ids and need an old->new mapping
  // built after everything they point at is converted — phase 2.
  if (fullKey === 'zenuml-embed-macro') return null;
  // Lite ships the AsyncAPI macro (ADR-0005 Option A); Full does NOT — the
  // full/diagramly manifestEdits strip it via test("zenuml-asyncapi"). The
  // custom content would migrate fine (Lite files AsyncAPI under the shared
  // zenuml-content-sequence type, which fullContentTypeForLiteType maps
  // cleanly), but rewriting the ADF to a module Full has no manifest entry for
  // republishes the page with a BROKEN macro where a working diagram was.
  // Leaving it as a Lite macro is strictly better than that.
  //
  // Full IS expected to enable AsyncAPI later. TO LIFT: delete these two lines
  // — see the "To lift" checklist in docs/adr/0005-asyncapi-macro-in-lite-full-
  // feasibility.md, which also covers the manifest/build work Full needs first.
  // Within this function nothing else changes: the key mapping and content-type
  // mapping above are already generic.
  if (fullKey === 'zenuml-asyncapi-macro') return null;
  return fullKey;
}

export const LITE_CONTENT_TYPE_PREFIX = 'ac:com.zenuml.confluence-addon-lite:';

/**
 * Converted content keeps the SAME custom-content key Lite stored it under —
 * only the app prefix changes. Deriving the key from the macro type looked
 * right and was wrong: `ApWrapper2.getContentKey()` writes every diagram type
 * under `zenuml-content-sequence`, so 2103 of 2104 mirrored graph bodies live
 * there, and a converted graph filed under `zenuml-content-graph` would be
 * content the app itself never creates. Returns null for anything that is not
 * a Lite type — an unrecognised source type skips the macro.
 */
export function fullContentTypeForLiteType(liteType: string | null | undefined): string | null {
  if (!liteType || !liteType.startsWith(LITE_CONTENT_TYPE_PREFIX)) return null;
  return FULL_CONTENT_TYPE_PREFIX + liteType.slice(LITE_CONTENT_TYPE_PREFIX.length);
}

/** Depth-first walk yielding every macro node that satisfies `wanted`. */
function collectExtensions(adf: unknown, wanted: (n: AdfExtensionNode) => boolean): AdfExtensionNode[] {
  const found: AdfExtensionNode[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const n = node as AdfExtensionNode;
    if (
      typeof n.type === 'string' &&
      ['extension', 'bodiedExtension', 'inlineExtension'].includes(n.type) &&
      wanted(n)
    ) {
      found.push(n);
    }
    Object.values(n).forEach(walk);
  };
  walk(adf);
  return found;
}

/** Every Forge macro node owned by the Lite app. */
export function collectLiteExtensions(adf: unknown): AdfExtensionNode[] {
  return collectExtensions(adf, (n) =>
    n.attrs?.extensionType === 'com.atlassian.ecosystem' &&
    parseExtensionKey(n.attrs.extensionKey)?.appId === LITE_APP_ID);
}

/** Lite macros still stored in the pre-Forge (Connect) shape, which this job does not convert. */
function countConnectLiteMacros(adf: unknown): number {
  return collectExtensions(adf, (n) =>
    n.attrs?.extensionType === 'com.atlassian.confluence.macro.core' &&
    /^zenuml-.+-lite$/.test(n.attrs.extensionKey ?? '')).length;
}

export interface RewriteIdentity {
  appId: string;
  environmentId: string;
  environmentType: string | null;
}

/**
 * The FIT carries `environmentId` as a full ARI
 * (`ari:cloud:ecosystem::environment/<appId>/<envUuid>`), while an
 * `extensionKey` needs only the trailing UUID. Concatenating the ARI
 * produced a malformed key on the first live staging conversion
 * (2026-08-11, job c5a6d954) — the macro rendered as an unknown extension.
 * Both shapes are accepted so this survives a future FIT change.
 */
export function normalizeEnvironmentId(value: string): string {
  const last = value.split('/').pop() ?? '';
  return /^[0-9a-f-]{36}$/.test(last) ? last : '';
}

/**
 * Rewrite one Lite extension node to Full, in place. Only the app-identity
 * fields, the content pointer, and the visible title change; localId (macro
 * identity — survives page copy) and everything else are preserved.
 */
export function rewriteExtensionNode(
  node: AdfExtensionNode,
  identity: RewriteIdentity,
  fullMacroKey: string,
  newCustomContentId: string,
): void {
  const path = `${identity.appId}/${identity.environmentId}/static/${fullMacroKey}`;
  node.attrs.extensionKey = path;
  if (typeof node.attrs.text === 'string') {
    node.attrs.text = node.attrs.text.replace(LITE_TITLE_INFIX, '');
  }
  const params = node.attrs.parameters;
  if (params) {
    params.extensionId = `ari:cloud:ecosystem::extension/${path}`;
    if (typeof params.extensionTitle === 'string') {
      params.extensionTitle = params.extensionTitle.replace(LITE_TITLE_INFIX, '');
    }
    if (identity.environmentType) params.forgeEnvironment = identity.environmentType;
    if (params.guestParams && typeof params.guestParams === 'object') {
      params.guestParams.customContentId = newCustomContentId;
      params.guestParams.updatedAt = new Date().toISOString();
    }
  }
}

// ---------------------------------------------------------------------------
// Remote + Confluence plumbing
// ---------------------------------------------------------------------------

interface ClaimedJob {
  id: string;
  spaceKey: string | null;
  /** The pages to work through. A space job has none until its first tick lists them. */
  pageIds: string[] | null;
  dryRun: boolean;
  requestSource: string;
  /** How many pages of the list earlier ticks already processed. */
  pageOffset?: number;
  /** Per-job override of PAGE_BATCH_LIMIT (staging uses it to exercise multi-batch). */
  pageBatchLimit?: number | null;
}

interface JobStats {
  /** Pages processed. The sum of the page outcomes below. */
  pagesTotal: number;
  /** Converted, or convertible in a dry run. */
  pagesSucceeded: number;
  pagesFailed: number;
  /** Left untouched: publishing could override somebody's unpublished edits. */
  pagesSkippedUnpublishedEdits: number;
  /** Left untouched: archived, deleted, or no longer readable by the app. */
  pagesSkippedNotCurrent: number;
  /** Left untouched: not in the job's space any more. */
  pagesSkippedMovedAway: number;
  pagesNothingToConvert: number;
  /** Blog posts and other content the search found but this job cannot convert. */
  contentSkippedNotPage: number;
  macrosConverted: number;
  macrosSkippedEmbed: number;
  // Counted separately from macrosSkippedUnknownKey: these are a deliberate,
  // known skip (Full ships no AsyncAPI macro — see mapLiteMacroKey), not an
  // unrecognised key. A non-zero value here tells the operator exactly what
  // was left behind on Lite rather than burying it in an "unknown" bucket.
  macrosSkippedAsyncApi: number;
  macrosSkippedUnknownKey: number;
  macrosSkippedBodyMissing: number;
  macrosSkippedConnectFormat: number;
  dryRun: boolean;
}

async function remoteJson(path: string, body: Record<string, unknown>): Promise<any> {
  const response = await invokeRemote('connect', {
    path,
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`remote ${path} -> ${response.status}`);
  }
  return response.json();
}

interface ConfluenceInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

class ConfluenceError extends Error {
  constructor(readonly status: number) {
    super(`confluence ${status}`);
  }
}

async function confluenceJson(path: ReturnType<typeof route>, init?: ConfluenceInit): Promise<any> {
  const response = await api.asApp().requestConfluence(path, {
    ...init,
    headers: { Accept: 'application/json', ...init?.headers },
  });
  if (!response.ok) {
    throw new ConfluenceError(response.status);
  }
  return response.json();
}

/** Every Lite macro, convertible or not, so a job also counts what stays on Lite. */
const LITE_MACRO_KEYS = [
  'zenuml-sequence-macro-lite',
  'zenuml-openapi-macro-lite',
  'zenuml-graph-macro-lite',
  'zenuml-embed-macro-lite',
  'zenuml-asyncapi-macro-lite',
];

/** Effective batch size for this job. */
export function batchLimitFor(job: { pageBatchLimit?: number | null }): number {
  const override = job.pageBatchLimit;
  return typeof override === 'number' && override > 0 && override <= PAGE_BATCH_LIMIT
    ? override
    : PAGE_BATCH_LIMIT;
}

/** Everything in the space that shows a Lite macro, each id once. */
async function findLiteContent(spaceKey: string): Promise<{ pageIds: string[]; notPages: number }> {
  const cql = `space = "${spaceKey}" and macro in (${LITE_MACRO_KEYS.map((k) => `"${k}"`).join(', ')})`;
  const typeById = new Map<string, string>();
  let cursor: string | null = null;
  do {
    const batch: any = cursor
      ? await confluenceJson(route`/wiki/rest/api/content/search?cql=${cql}&limit=${String(CQL_PAGE_LIMIT)}&cursor=${cursor}`)
      : await confluenceJson(route`/wiki/rest/api/content/search?cql=${cql}&limit=${String(CQL_PAGE_LIMIT)}`);
    for (const { id, type } of batch.results) typeById.set(String(id), type);
    cursor = nextCursor(batch);
  } while (cursor);
  const pageIds = [...typeById.keys()].filter((id) => typeById.get(id) === 'page');
  return { pageIds, notPages: typeById.size - pageIds.length };
}

/** Pages can leave the space during a job of many hours, so each one is compared with this id. */
async function findSpaceId(spaceKey: string): Promise<string> {
  const { results } = await confluenceJson(route`/wiki/api/v2/spaces?keys=${spaceKey}`);
  return String(results[0].id);
}

function nextCursor(batch: any): string | null {
  return batch._links?.next ? new URL(`https://x${batch._links.next}`).searchParams.get('cursor') : null;
}

interface PageDoc {
  id: string;
  title: string;
  version: { number: number };
  /** The stored ADF string, kept as read. */
  adfValue: string;
}

/** What happened to a page, named after the count it goes into. */
type PageOutcome =
  | 'pagesSucceeded'
  | 'pagesFailed'
  | 'pagesSkippedUnpublishedEdits'
  | 'pagesSkippedNotCurrent'
  | 'pagesSkippedMovedAway'
  | 'pagesNothingToConvert';

/** Kept with the job so an operator can find a page and restore its earlier version. */
interface PageVersions {
  before: number | null;
  after: number | null;
}

/** The published page, or why this job must leave it alone. A null space accepts a page anywhere. */
async function readPage(pageId: string, spaceId: string | null): Promise<PageDoc | PageOutcome> {
  let p: any;
  try {
    p = await confluenceJson(route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`);
  } catch (e) {
    if (e instanceof ConfluenceError && e.status === 404) return 'pagesSkippedNotCurrent';
    throw e;
  }
  if (p.status !== 'current') return 'pagesSkippedNotCurrent';
  if (spaceId && String(p.spaceId) !== spaceId) return 'pagesSkippedMovedAway';
  return {
    id: String(p.id),
    title: p.title,
    version: { number: p.version.number },
    adfValue: p.body.atlas_doc_format.value,
  };
}

/** A paragraph with no text, no formatting and nothing but its editor id. */
function isEmptyParagraph(node: unknown): boolean {
  const { type, content, attrs, ...rest } = (node ?? {}) as Record<string, any>;
  return type === 'paragraph' && isEmpty(content) && isEmpty(omit(attrs, 'localId')) && isEmpty(rest);
}

/**
 * Enter after the last macro, or an API write to a page created empty, leaves one
 * empty paragraph at the end of the draft and nothing else.
 */
function isSameBody(draft: any, published: any): boolean {
  if (isEqual(draft, published)) return true;
  const content = draft?.content;
  return Array.isArray(content) && isEmptyParagraph(content[content.length - 1])
    && isEqual({ ...draft, content: content.slice(0, -1) }, published);
}

/**
 * Confluence keeps a draft beside every page opened in the editor; after a
 * publish it equals the published page. Any difference in title or parsed body is
 * treated as somebody's unpublished edit, except key order and one empty
 * paragraph added at the end of the draft.
 * An unreadable draft throws, which fails the page unchanged.
 */
async function hasUnpublishedEdits(page: PageDoc): Promise<boolean> {
  const draft = await confluenceJson(
    route`/wiki/api/v2/pages/${page.id}?body-format=atlas_doc_format&get-draft=true`,
  );
  return draft.title !== page.title
    || !isSameBody(JSON.parse(draft.body.atlas_doc_format.value), JSON.parse(page.adfValue));
}

interface LiteSource {
  type: string;
  title: string;
  /** Diagram JSON for the Full copy, including where it came from. */
  body: string;
}

/** The Lite diagram as Confluence has it now, or null when there is nothing to copy. */
async function readLiteSource(contentId: string): Promise<LiteSource | null> {
  let content: any;
  try {
    content = await confluenceJson(route`/wiki/api/v2/custom-content/${contentId}?body-format=raw`);
  } catch (e) {
    if (e instanceof ConfluenceError && e.status === 404) return null;
    throw e;
  }
  const diagram = parseDiagram(content.body?.raw?.value);
  if (content.status !== 'current' || !diagram) return null;
  return {
    type: content.type,
    title: content.title,
    body: JSON.stringify({
      ...diagram,
      liteSource: {
        contentId,
        version: content.version.number,
        authorId: content.authorId,
        createdAt: content.createdAt,
        versionAuthorId: content.version.authorId,
        versionCreatedAt: content.version.createdAt,
      },
    }),
  };
}

function parseDiagram(raw: string): object | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The page's Full diagram with exactly this body, left there by an earlier attempt. */
async function findExistingCopy(type: string, body: string, pageId: string): Promise<string | null> {
  let cursor: string | null = null;
  do {
    const batch: any = cursor
      ? await confluenceJson(route`/wiki/api/v2/pages/${pageId}/custom-content?type=${type}&body-format=raw&limit=50&cursor=${cursor}`)
      : await confluenceJson(route`/wiki/api/v2/pages/${pageId}/custom-content?type=${type}&body-format=raw&limit=50`);
    const match = batch.results.find((c: any) => c.body?.raw?.value === body);
    if (match) return String(match.id);
    cursor = nextCursor(batch);
  } while (cursor);
  return null;
}

async function createFullCustomContent(type: string, source: LiteSource, pageId: string): Promise<string> {
  const created = await confluenceJson(route`/wiki/api/v2/custom-content`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type,
      title: source.title || `Untitled ${new Date().toISOString()}`,
      body: { value: source.body, representation: 'raw' },
      pageId,
    }),
  });
  if (!created?.id) throw new Error('custom-content create returned no id');
  return String(created.id);
}

/** False when the page got a newer version since it was read. */
async function publishPage(page: PageDoc, adf: unknown): Promise<boolean> {
  try {
    await confluenceJson(route`/wiki/api/v2/pages/${page.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: page.id,
        status: 'current',
        title: page.title,
        body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
        version: {
          number: page.version.number + 1,
          message: 'ZenUML: convert Lite macros to Full',
        },
      }),
    });
    return true;
  } catch (e) {
    if (e instanceof ConfluenceError && e.status === 409) return false;
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Job execution
// ---------------------------------------------------------------------------

async function convertPage(
  pageId: string,
  spaceId: string | null,
  identity: RewriteIdentity,
  dryRun: boolean,
  stats: JobStats,
  versions: PageVersions,
): Promise<PageOutcome> {
  const page = await readPage(pageId, spaceId);
  if (typeof page === 'string') return page;
  versions.before = page.version.number;
  const adf = JSON.parse(page.adfValue);
  stats.macrosSkippedConnectFormat += countConnectLiteMacros(adf);

  // Macros grouped by Lite diagram: macros that share one diagram keep sharing it.
  const macrosByContentId = new Map<string, { node: AdfExtensionNode; fullKey: string }[]>();
  for (const node of collectLiteExtensions(adf)) {
    const parsed = parseExtensionKey(node.attrs.extensionKey)!;
    const fullKey = mapLiteMacroKey(parsed.macroKey);
    const liteContentId = node.attrs.parameters?.guestParams?.customContentId;
    if (!fullKey) {
      if (parsed.macroKey === 'zenuml-embed-macro-lite') stats.macrosSkippedEmbed += 1;
      else if (parsed.macroKey === 'zenuml-asyncapi-macro-lite') stats.macrosSkippedAsyncApi += 1;
      else stats.macrosSkippedUnknownKey += 1;
      continue;
    }
    if (typeof liteContentId !== 'string' || !liteContentId) {
      stats.macrosSkippedBodyMissing += 1;
      continue;
    }
    const macros = macrosByContentId.get(liteContentId) ?? [];
    macrosByContentId.set(liteContentId, [...macros, { node, fullKey }]);
  }

  // The plan is complete before the first write, and a dry run stops at it, so
  // both report the same counts.
  const plan: { source: LiteSource; fullType: string; macros: { node: AdfExtensionNode; fullKey: string }[] }[] = [];
  for (const [liteContentId, macros] of macrosByContentId) {
    const source = await readLiteSource(liteContentId);
    if (!source) {
      stats.macrosSkippedBodyMissing += macros.length;
      continue;
    }
    const fullType = fullContentTypeForLiteType(source.type);
    if (!fullType) {
      stats.macrosSkippedUnknownKey += macros.length;
      continue;
    }
    plan.push({ source, fullType, macros });
  }

  if (plan.length === 0) return 'pagesNothingToConvert';
  if (await hasUnpublishedEdits(page)) return 'pagesSkippedUnpublishedEdits';
  if (!dryRun) {
    for (const { source, fullType, macros } of plan) {
      const fullId = (await findExistingCopy(fullType, source.body, page.id))
        ?? (await createFullCustomContent(fullType, source, page.id));
      for (const { node, fullKey } of macros) rewriteExtensionNode(node, identity, fullKey, fullId);
    }
    // Creating the copies takes time; somebody may have removed, moved or started editing the page.
    const pageNow = await readPage(pageId, spaceId);
    if (typeof pageNow === 'string') return pageNow;
    if ((await hasUnpublishedEdits(page)) || !(await publishPage(page, adf))) return 'pagesSkippedUnpublishedEdits';
    versions.after = page.version.number + 1;
  }
  stats.macrosConverted += plan.reduce((n, { macros }) => n + macros.length, 0);
  return 'pagesSucceeded';
}

export async function runConversionTick(): Promise<void> {
  const claim = await remoteJson('/conversion/claim', {});
  if (!claim.job) return;

  const job: ClaimedJob = claim.job;
  const identity: RewriteIdentity = {
    appId: normalizeEnvironmentId(claim.app?.appId ?? '') || (claim.app?.appId ?? ''),
    environmentId: normalizeEnvironmentId(claim.app?.environmentId ?? ''),
    environmentType: claim.app?.environmentType ?? null,
  };
  // Deliberate: one line per claimed job. The first staging conversions
  // produced a malformed extensionKey and nothing in the logs distinguished
  // "old bundle still deployed" from "normalisation not applied", because the
  // happy path was silent. Identity is app/environment metadata, not tenant
  // content, so it is safe to log.
  console.log('[lite2full] claimed', {
    jobId: job.id,
    rawAppId: claim.app?.appId,
    rawEnvironmentId: claim.app?.environmentId,
    derivedAppId: identity.appId,
    derivedEnvironmentId: identity.environmentId,
    dryRun: job.dryRun,
  });

  if (!identity.appId || !identity.environmentId) {
    await remoteJson('/conversion/report', {
      jobId: job.id,
      status: 'failed',
      failureStage: 'claim',
      stats: { dryRun: job.dryRun },
    });
    return;
  }

  const stats: JobStats = {
    pagesTotal: 0,
    pagesSucceeded: 0,
    pagesFailed: 0,
    pagesSkippedUnpublishedEdits: 0,
    pagesSkippedNotCurrent: 0,
    pagesSkippedMovedAway: 0,
    pagesNothingToConvert: 0,
    contentSkippedNotPage: 0,
    macrosConverted: 0,
    macrosSkippedEmbed: 0,
    macrosSkippedAsyncApi: 0,
    macrosSkippedUnknownKey: 0,
    macrosSkippedBodyMissing: 0,
    macrosSkippedConnectFormat: 0,
    dryRun: job.dryRun,
  };

  // A space job lists its pages once. The backend keeps the list, so later
  // ticks take the next slice of it exactly like a job for named pages does.
  let pageIds = job.pageIds;
  let spaceId: string | null = null;
  try {
    if (job.spaceKey) spaceId = await findSpaceId(job.spaceKey);
    if (!pageIds) {
      const found = await findLiteContent(job.spaceKey!);
      pageIds = found.pageIds;
      stats.contentSkippedNotPage = found.notPages;
    }
  } catch (e) {
    console.error('[lite2full] job failed', { jobId: job.id, reason: (e as Error).message });
    await remoteJson('/conversion/report', { jobId: job.id, status: 'failed', failureStage: 'page_read', stats });
    return;
  }

  const offset = job.pageOffset ?? 0;
  const batch = pageIds.slice(offset, offset + batchLimitFor(job));
  stats.pagesTotal = batch.length;
  const pageResults: [pageId: string, outcome: PageOutcome, before: number | null, after: number | null][] = [];
  for (const pageId of batch) {
    const versions: PageVersions = { before: null, after: null };
    let outcome: PageOutcome = 'pagesFailed';
    try {
      outcome = await convertPage(pageId, spaceId, identity, job.dryRun, stats, versions);
    } catch (e) {
      console.error('[lite2full] page failed', { pageId, reason: (e as Error).message });
    }
    stats[outcome] += 1;
    pageResults.push([pageId, outcome, versions.before, versions.after]);
  }

  await remoteJson('/conversion/report', {
    jobId: job.id,
    status: offset + batch.length < pageIds.length ? 'requeue' : 'done',
    pagesProcessed: batch.length,
    // Only a list this tick made; the backend already has any other.
    pageIds: job.pageIds ? undefined : pageIds,
    pageResults,
    stats,
  });
}

export const scheduledHandler = () => runConversionTick();
