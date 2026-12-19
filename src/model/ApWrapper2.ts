import {trackEvent, addonKey, connectKeyOverride} from '@/utils/window';
import { ERROR_MESSAGE_MAX, errorMessage } from '@/lib/errors.js';
import { httpStatusProp } from '@/utils/analytics/legacyErrorProps';
import time from '@/utils/timer';
import * as renderPerf from '@/utils/analytics/renderPerf';
import { describeThrownFetchError } from '@/utils/fetchErrorDiagnostics';
import {IMacroData} from "@/model/IMacroData";
import {IContentProperty} from "@/model/IContentProperty";
import {ICustomContent, ICustomContentV2} from "@/model/ICustomContent";
import {IUser} from "@/model/IUser";
import {ILicense} from "@/model/ILicense";
import {DataSource, Diagram, DiagramType} from "@/model/Diagram/Diagram";
import {getCodeFromDiagram} from "@/model/Diagram/DiagramTypeConfig";
import {normalizeMermaidWhitespace} from "@/utils/mermaid/normalizeWhitespace";
import {
  ICustomContentResponseBodyV2
} from "@/model/ICustomContentResponseBody";
import {AtlasPage} from "@/model/page/AtlasPage";
import {ISpace, LocationTarget} from './ILocationContext';
import {Attachment} from './ConfluenceTypes';
import { loadAllPaginatedData, loadPaginatedDataUntil } from '@/utils/requestUtil';
import { keepLiveParentPageContent } from '@/utils/orphanFilter';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { trackSamplePageViewed } from '@/utils/analytics/samplePageViewed';
import { resolveForgeSpace } from '@/utils/ContextParameters/ContextParameters';
import {forgeRequest, type ForgeRequestOptions} from '@/utils/requestUtil';
import { SpaceAdmin } from './SpaceAdmin';
import SpaceAdminResolver from './permissions/SpaceAdminResolver';
import { isValidCustomContentId } from '@/utils/customContentId';
import { WRITE_CONTAINER_ID, assertCanEditPageForWrite, customContentWritePageId, isCustomContentWrite } from '@/features/titleDraft/canEdit';
import { isUsablePageId } from '@/utils/pageId';
import { customContentContainerId } from '@/utils/customContentContainer';
import { classifyCreateNotFound, parseContentOperations, parseSpaceProbe, SaveFailureDiagnosis } from '@/model/saveFailureDiagnosis';
import { responseMetaOf } from '@/utils/responseMeta';
import { forgetOrphanOutcome, recallOrphanOutcome, rememberOrphanOutcome } from '@/model/orphanRecoveryMemo';

export enum VersionType {
  Lite = 'lite',
  Full = 'full'
}

const CUSTOM_CONTENT_TYPES = ['zenuml-content-sequence', 'zenuml-content-graph'];
// AsyncAPI variant only registers `async-api-doc` in its manifest — the
// key is preserved from the standalone AsyncAPI-Conf-V2 app so existing
// customer docs stored under `ac:my-api:async-api-doc` keep working.
// Querying for sequence/graph keys here would return 400 from the v1/v2
// search APIs ("Unsupported value for type").
const ASYNCAPI_CUSTOM_CONTENT_TYPES = ['async-api-doc'];
// Diagramly stores EVERY diagram under one key, `gpt-custom-content-key`
// (package.json `forge:deploy:diagramly:*`), where lite/full split theirs across
// zenuml-content-sequence/-graph. Omitting this branch made the search CQL ask
// for two types the variant never writes, so every diagram-discovery caller came
// back empty on Diagramly: the homepage feed card rendered only example rows and
// Agent Link's search_diagrams / list_diagrams listed nothing (#524, observed on
// production 2026-08-21).
//
// customContentTypesForVariant() is the ONLY place that decides which types a
// variant queries. Every type list sent to Confluence — the search CQL clause,
// getMacroContentTypes(), findLegacyCustomContentByUuid() — must derive from it;
// a call site that names CUSTOM_CONTENT_TYPES directly asks AsyncAPI for types it
// never registered and gets 400 "Unsupported value for type" (#403).
const DIAGRAMLY_CUSTOM_CONTENT_TYPES = ['gpt-custom-content-key'];
function customContentTypesForVariant(): string[] {
  if (forgeGlobal.isAsyncApi) return ASYNCAPI_CUSTOM_CONTENT_TYPES;
  if (forgeGlobal.isDiagramly) return DIAGRAMLY_CUSTOM_CONTENT_TYPES;
  return CUSTOM_CONTENT_TYPES;
}

// One raw candidate hit for the Agent Link discovery tools (search_diagrams /
// list_diagrams — see searchDiagramsForge). Assembled from a v1 CQL search
// (excerpt / spaceKey / lastModified) enriched with the v2 body (the exact
// diagramType + pageId the search response can't carry, because
// sequence/mermaid/plantuml/openapi all share ONE custom-content type).
export interface DiagramSearchHit {
  contentId: string;
  title: string;
  diagramType: string;
  spaceKey: string;
  pageId: string;
  excerpt: string;
  lastModified: string;
  /** Only with `withLastUpdater`: who saved the latest version, and Confluence's "2 hours ago" text. */
  lastUpdatedBy?: string;
  friendlyLastModified?: string;
}

// Map an Agent Link logical diagram-type filter value (lowercased) to the
// coarse custom-content type KEY it is stored under. sequence/mermaid/plantuml/
// openapi share `zenuml-content-sequence` (discriminated by the body's
// `diagramType`), so the CQL type clause only narrows graph-vs-rest — the exact
// type is an executor-side post-filter on the body JSON (evidence:
// U-cql-feasibility.md §4).
const DIAGRAM_TYPE_TO_CONTENT_KEY: Record<string, string> = {
  sequence: 'zenuml-content-sequence',
  mermaid: 'zenuml-content-sequence',
  plantuml: 'zenuml-content-sequence',
  openapi: 'zenuml-content-sequence',
  graph: 'zenuml-content-graph',
  asyncapi: 'async-api-doc',
};

// CQL excerpts come back pre-highlighted with `@@@hl@@@word@@@endhl@@@` markers
// (evidence: U-cql-feasibility.md §2). Strip the markers to plain snippet text
// and collapse whitespace — the agent re-ranks on meaning, not on markup.
function cleanCqlExcerpt(excerpt: unknown): string {
  if (typeof excerpt !== 'string') return '';
  return excerpt
    .replace(/@@@hl@@@/g, '')
    .replace(/@@@endhl@@@/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ZEN-1170 Defect 1: discriminated result for legacy content-property reads.
// Viewers can collapse anything non-'ok' to "no content"; editors must
// distinguish 'not_found' (legitimate new macro — body genuinely doesn't
// exist) from forbidden/error/page_not_found (unsafe to treat as new —
// would risk overwriting legacy data on save).
//
// CRITICAL: on the V2 endpoint `/pages/{pageId}/properties?key={key}`:
//   - HTTP 200 + `results: []` = key genuinely not present → 'not_found' (safe)
//   - HTTP 404                  = PAGE itself not reachable → 'page_not_found' (unsafe)
// The 404 means we couldn't verify whether the key exists, so the editor
// must fail closed and refuse to mount a fresh placeholder.
export type ContentPropertyV2Result =
  | { status: 'ok'; property: IContentProperty }
  | { status: 'not_found' }
  | { status: 'page_not_found' }
  | { status: 'forbidden' }
  | { status: 'error'; reason: 'http' | 'parse' | 'thrown'; httpStatus?: number };

// Threaded through loadCustomContentWithOrphanRecovery
// -> fetchCustomContentByIdV2WithStatus -> parseCustomContentByIdV2Response.
export interface LoadCustomContentOpts {
  // 'cross-page-only' (viewer surfaces): skip the full-page ADF scan and
  // derive the verdict from the zero-network pageId comparison alone.
  // Same-page duplicates are invisible to that check by construction — they
  // are detected on edit/config surfaces only, whose blocking detectCopy
  // guards the save-fork path. Omitted/'full' preserves the blocking scan
  // for every other caller.
  copyCheckMode?: 'full' | 'cross-page-only';
}

/**
 * Classify a v2 custom-content `{ errors: [...] }` envelope. Strict 404
 * detection: every error in the array must be a true 404 (status === 404 AND
 * code === 'NOT_FOUND'). A mixed array — or a single error with mismatched
 * status/code — must be treated as 'other_error' so recovery does not trigger
 * and the write path does not fall through to create on transient failures.
 */
function classifyCustomContentErrors(errors: any[]): {
  status: 'not_found' | 'other_error';
  httpStatus?: number;
  errorCode?: string;
} {
  const allStrictNotFound = errors.every(
    (err: any) => err?.status === 404 && err?.code === 'NOT_FOUND',
  );
  const firstError = errors[0] ?? {};
  return {
    status: allStrictNotFound ? 'not_found' : 'other_error',
    httpStatus: typeof firstError.status === 'number' ? firstError.status : undefined,
    errorCode: firstError.code != null ? String(firstError.code) : undefined,
  };
}


/** Records per `/wiki/api/v2/custom-content` call (the endpoint's maximum). */
export const SEARCH_CUSTOM_CONTENT_PAGE_SIZE = 250;
/**
 * Most records `searchCustomContent` reads (8 calls). Results are sorted
 * newest-modified first, so anything past the cap is the least recently
 * edited content, not the newest.
 */
export const SEARCH_CUSTOM_CONTENT_MAX_ITEMS = 2000;

/** Turn a v2 `_links.next` value into a path `requestConfluence` accepts. */
export function customContentNextUrl(next: unknown): string | undefined {
  if (typeof next !== 'string' || !next) return undefined;
  let path = next;
  if (/^https?:\/\//i.test(path)) {
    try {
      const u = new URL(path);
      path = `${u.pathname}${u.search}`;
    } catch {
      return undefined;
    }
  }
  if (path.startsWith('/wiki/')) return path;
  if (path.startsWith('/api/v2/')) return `/wiki${path}`;
  return undefined;
}

/**
 * Follow `_links.next` from `firstUrl` until there is no next page or
 * `maxItems` records are collected. A failed first call throws; a failed
 * later call keeps the records already read (`partial: true`). Records are
 * de-duplicated by id, since cursor paging can repeat a row edited between
 * calls.
 */
export async function collectCustomContentPages(
  firstUrl: string,
  maxItems: number,
): Promise<{ records: any[]; truncated: boolean; partial: boolean; pages: number }> {
  const records: any[] = [];
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  let url: string | undefined = firstUrl;
  let pages = 0;
  let partial = false;
  while (url && records.length < maxItems && !seenUrls.has(url)) {
    seenUrls.add(url);
    let response: any;
    try {
      response = await forgeRequest(url);
    } catch (e) {
      if (pages === 0) throw e;
      partial = true;
      break;
    }
    pages += 1;
    if (!response || !Array.isArray(response.results)) {
      if (pages > 1) partial = true;
      break;
    }
    for (const item of response.results) {
      const id = item?.id != null ? String(item.id) : undefined;
      if (id) {
        if (seenIds.has(id)) continue;
        seenIds.add(id);
      }
      records.push(item);
      if (records.length >= maxItems) break;
    }
    url = customContentNextUrl(response._links?.next);
  }
  return { records, truncated: !!url && records.length >= maxItems, partial, pages };
}

export default class ApWrapper2 {
  versionType: VersionType;
  _page: AtlasPage;
  currentUser: IUser | undefined;
  currentSpace: ISpace | undefined;
  currentPageId: string | undefined;
  currentPageUrl: string | undefined;
  baseUrl: string | undefined;
  locationTarget: LocationTarget | undefined;
  license: ILicense | undefined;
  private readonly spaceAdminResolver: SpaceAdminResolver;

  constructor() {
    this.versionType = this.isLite() ? VersionType.Lite : VersionType.Full;
    this._page = new AtlasPage();
    this.spaceAdminResolver = new SpaceAdminResolver(this);
  }

  async initializeContext(): Promise<void> {
    try {
      this.currentUser = await this._getCurrentUser();
      this.currentSpace = await this.getCurrentSpace();
      this.currentPageUrl = await this._getCurrentPageUrl();
      this.baseUrl = await this._getBaseUrl();
      this.locationTarget = await this._getLocationTarget();
      this.currentPageId = forgeGlobal.forgeContext?.extension?.content?.id || await this._page.getPageId();
      if (this.versionType === VersionType.Full) {
        this.license = forgeGlobal.forgeContext?.license;
      }

      if (window) {
        //@ts-ignore
        window.initialContext = {
          currentUser: this.currentUser,
          currentSpace: this.currentSpace,
          currentPageUrl: this.currentPageUrl,
          currentPageId: this.currentPageId,
          locationTarget: this.locationTarget
        };
      }
    } catch (e: any) {
      console.error(e);
      trackEvent('error', 'initializeContext', e.message);
    }
  }

  async getMacroData(): Promise<IMacroData | undefined> {
    return forgeGlobal.forgeContext?.extension?.config as IMacroData | undefined;
  }

  // ZEN-1170 Defect 1: discriminated content-property read used by the Forge
  // viewer/editor legacy-fallback paths. It reports WHY a read failed rather
  // than collapsing every failure to `undefined`: for an editor a transient
  // 403 must not look identical to "no legacy property", or the user could
  // save over the legacy data.
  async getContentPropertyV2(key: string): Promise<ContentPropertyV2Result> {
    // Resolve pageId with the same fallback chain as initializeContext, since
    // not every Forge entry point calls initializeContext() before reaching
    // here (e.g. forge-graph-editor.ts). Without this fallback, the editor's
    // legacy-fallback path would always see status='error' and incorrectly
    // mount EMPTY_GRAPH with saves blocked instead of restoring the legacy
    // diagram body.
    let pageId = this.currentPageId
      || forgeGlobal.forgeContext?.extension?.content?.id;
    if (!pageId) {
      try { pageId = await this._page.getPageId(); } catch { /* fall through */ }
    }
    if (!pageId) return { status: 'error', reason: 'thrown' };
    try {
      // Use V2 properties endpoint with ?key= filter. The V1 endpoint
      // (/wiki/rest/api/content/{id}/property/{key}) returns 410 Gone via
      // Forge's requestConfluence proxy even though it still works for
      // direct REST clients. V2 supports the same get-by-key shape via
      // query param + returns a results array.
      const url = `/wiki/api/v2/pages/${encodeURIComponent(pageId)}/properties?key=${encodeURIComponent(key)}`;
      const { requestConfluence } = await import('@forge/bridge');
      const res = await requestConfluence(url);
      if (res.status === 403) return { status: 'forbidden' };
      // V2 404 = the PAGE isn't reachable (wrong id, deleted, perms). It is
      // NOT the same as "key doesn't exist on this page" — that's a 200 with
      // empty results. Returning 'not_found' here would let editors treat a
      // failed page lookup as "safe to start fresh" and destructively save
      // over legacy data on a different page id we never actually probed.
      if (res.status === 404) return { status: 'page_not_found' };
      if (!res.ok) return { status: 'error', reason: 'http', httpStatus: res.status };
      try {
        const body = (await res.json()) as { results?: Array<{ value?: unknown; version?: { number: number } }> };
        const first = body.results?.[0];
        if (!first) return { status: 'not_found' }; // V2 returns 200 with empty results for missing key
        return {
          status: 'ok',
          property: { value: first.value as IContentProperty['value'], version: first.version },
        };
      } catch {
        return { status: 'error', reason: 'parse' };
      }
    } catch {
      return { status: 'error', reason: 'thrown' };
    }
  }

  // All document types will be using the same content key.
  // Old documents that uses the old content key will not be migrated.
  // We may migrate them in the future.
  // AsyncAPI variant is a special case: it ships its own custom-content
  // module (`async-api-doc`) because it was merged in from the standalone
  // AsyncAPI-Conf-V2 app. The key + connect prefix match what that app
  // used (`ac:my-api:async-api-doc`) so existing customer documents
  // stored under that type remain accessible after the merge.
  getContentKey() {
    if (forgeGlobal.isDiagramly) return 'gpt-custom-content-key';
    if (forgeGlobal.isAsyncApi) return 'async-api-doc';
    return 'zenuml-content-sequence';
  }

  getCustomContentTypePrefix() {
    // A development environment deployed with its own Connect key (so it can
    // sit next to another environment of the same app on one site) registers
    // its custom-content types under that key. Staging and production builds
    // never set it. See docs/reference/dev-connect-key.md.
    const override = connectKeyOverride();
    if (override) return `ac:${override}`;
    let key;
    if (forgeGlobal.isDiagramly) {
      key = 'gptdock-confluence';
    } else if (forgeGlobal.isAsyncApi) {
      // Matches the asyncapi variant's connect bridge key (`my-api`) so
      // the full type resolves to `ac:my-api:async-api-doc` — same key
      // the standalone AsyncAPI-Conf-V2 app used. Critical for migrating
      // existing installs without orphaning their documents.
      key = 'my-api';
    } else {
      key = `com.zenuml.confluence-addon${forgeGlobal.isLite ? '-lite' : ''}`;
    }
    return `ac:${key}`;
  }

  getCustomContentType() {
    return `${this.getCustomContentTypePrefix()}:${this.getContentKey()}`;
  }

  customContentType(type: string) {
    return `${this.getCustomContentTypePrefix()}:${type}`;
  }

  // Fully-qualified custom-content types for the diagram macros, used to
  // enumerate/count a space's macros via the V2 space custom-content endpoint.
  getMacroContentTypes(): string[] {
    return customContentTypesForVariant().map((type) => this.customContentType(type));
  }

  async createCustomContentV2(content: Diagram): Promise<ICustomContentResponseBodyV2> {
    const type = this.getCustomContentType();
    // ZEN-1170: strip UI/control-plane fields before serializing. See
    // saveCustomContentV2 for the full rationale — these flags drive viewer
    // chrome and persistence behavior and must never round-trip through
    // the stored CC body, or the migrated macro stays trapped in the
    // recovery UI forever. saveCustomContentV2's update branch sanitises
    // there; this is the direct-create branch (called e.g. by
    // saveToPlatform when source !== 'custom-content',
    // which is the Defect 1 legacy-migration path).
    const sanitizedContent = this.sanitizeCustomContentBody(content);
    if (content.titleDraftPristine) sanitizedContent.titleDraftPristine = true;
    const data: any = {
      "type": type,
      "title": content.title || `Untitled ${new Date().toISOString()}`,
      "body": {
        "value": JSON.stringify(sanitizedContent),
        "representation": "raw"
      }
    };

    // Custom-content v2 requires exactly one parent (pageId / spaceId /
    // blogPostId / customContentId). Macro saves always have a pageId via
    // forgeContext.extension.content.id, but space-app dashboards (e.g.
    // asyncapi's "Create New API") run outside a page — there's no
    // extension.content, so pageId is undefined and the POST fails 400.
    // Fall back to spaceId from forgeContext.extension.space when no page
    // is in scope.
    //
    // conf-app#523: an unpublished (draft) page reports its id as the sentinel
    // "0", which is truthy but is not a parent Confluence can resolve (404
    // "parent page 0 not found"). Treat it like "no page" and use the space.
    //
    // A macro in a blog post reports the blog post's id as content.id with
    // type 'blogpost'. That id must go out as `blogPostId`: sent as `pageId`,
    // Confluence answers 404 "Unable to find container content. Container
    // content type is page" (lite-stg, 2026-12-04), so no diagram could be
    // created in a blog post at all.
    const pageId = await this._getCurrentPageId();
    if (isUsablePageId(pageId)) {
      if (this._isBlogPostHost()) {
        data.blogPostId = pageId;
      } else {
        data.pageId = pageId;
      }
    } else {
      const space = await this.getCurrentSpace();
      if (space?.id) {
        data.spaceId = space.id;
      } else {
        throw new Error('createCustomContentV2: no page or space context available');
      }
    }

    const response = await this.request('/api/v2/custom-content', 'POST', data);
    return this.assertSavedCustomContent(response, 'create');
  }

  /**
   * Read-only probe behind `save_failed_diagnosed`: what may the CALLER create
   * on the host page, per Confluence itself. One v2 GET with
   * `include-operations=true`; `operations.results` carries
   * `create / <our custom-content type>` only when the space grants the caller
   * "Add attachments" (verified 2026-08-30 on lite-stg with v1, 2026-09-11 with
   * v2: a user holding "Add pages" only lists create/page but neither
   * create/attachment nor our type).
   *
   * Not v1: `/rest/api/content/{id}?expand=operations` answers **410 Gone**
   * through Forge's requestConfluence proxy (lite-stg 2026-09-11,
   * `probe_http_status: 410`, same as the content-property endpoint noted in
   * loadLegacyContentProperty), which is why every save_failed_diagnosed
   * fired before this change said page_unreachable. A page the author has
   * not published yet is a draft; v2 answers its id with 404 unless
   * `get-draft=true` is passed, so a 404 is retried once that way before the
   * page is called unreachable (the draft lists the same create operations).
   * Never throws — a failed probe is reported as `probe_status: 'failed'` so
   * the save error path can never be made worse by its own diagnostics.
   */
  async diagnoseCreateNotFound(): Promise<SaveFailureDiagnosis> {
    try {
      const pageId = await this._getCurrentPageId();
      if (!pageId) return { probe_status: 'failed' };
      const ccType = this.getCustomContentType();
      const encodedPageId = encodeURIComponent(pageId);
      // A blog post is not addressable under /pages (404 for every caller),
      // so a blog host is probed under /blogposts or it always reads as
      // page_unreachable.
      const collection = this._isBlogPostHost() ? 'blogposts' : 'pages';
      const body = await this.request(`/api/v2/${collection}/${encodedPageId}?include-operations=true`);
      const pageMeta = responseMetaOf(body);
      const pageIdentity = {
        ...(pageMeta?.http_status !== undefined ? { probe_response_status: pageMeta.http_status } : {}),
        ...(pageMeta?.trace_id ? { probe_trace_id: pageMeta.trace_id } : {}),
      };
      const diagnosis = { ...parseContentOperations(body, ccType), ...pageIdentity };
      if (diagnosis.probe_status !== 'page_unreachable' || diagnosis.probe_http_status !== 404) {
        return diagnosis;
      }
      const draftBody = await this.request(`/api/v2/${collection}/${encodedPageId}?include-operations=true&get-draft=true`);
      const draftMeta = responseMetaOf(draftBody);
      const draftDiagnosis = {
        ...parseContentOperations(draftBody, ccType),
        ...pageIdentity,
        ...(draftMeta?.http_status !== undefined ? { draft_probe_response_status: draftMeta.http_status } : {}),
        ...(draftMeta?.trace_id ? { draft_probe_trace_id: draftMeta.trace_id } : {}),
      };
      if (draftDiagnosis.probe_status !== 'page_unreachable') return draftDiagnosis;
      return { ...draftDiagnosis, ...(await this._probeSpaceVisibility()) };
    } catch (e) {
      console.warn('diagnoseCreateNotFound: probe failed', (e as Error)?.message ?? e);
      return { probe_status: 'failed' };
    }
  }

  /**
   * Control read for diagnoseCreateNotFound, made only after the host page
   * answered page_unreachable: can the caller still see the host SPACE? A
   * visible space points at a page-level cause; an invisible one says
   * Confluence refused the caller the whole space at that moment. Never
   * throws.
   */
  async _probeSpaceVisibility(): Promise<Pick<SaveFailureDiagnosis, 'space_probe_status' | 'space_probe_http_status'>> {
    try {
      const space = await this.getCurrentSpace();
      if (space?.id) {
        return parseSpaceProbe(await this.request(`/api/v2/spaces/${encodeURIComponent(String(space.id))}`));
      }
      if (space?.key) {
        return parseSpaceProbe(await this.request(`/api/v2/spaces?keys=${encodeURIComponent(space.key)}&limit=1`));
      }
      return { space_probe_status: 'failed' };
    } catch (e) {
      console.warn('diagnoseCreateNotFound: space probe failed', (e as Error)?.message ?? e);
      return { space_probe_status: 'failed' };
    }
  }

  // conf-app#320: forgeRequest returns the parsed JSON body regardless of HTTP
  // status, so a failed create/update (400/403/429/5xx) surfaces as
  // `{ errors: [...] }` with no `id`. Returning that as success made
  // saveToPlatform stringify `undefined` -> the literal "undefined", which then
  // got written back into the macro config (permanent orphan) AND fired an
  // optimistic macro_create_succeeded. Refuse to treat an id-less response as a
  // successful save: throw so editor save handlers keep the editor open for retry.
  private assertSavedCustomContent(
    response: any,
    op: 'create' | 'update',
  ): ICustomContentResponseBodyV2 {
    if (!response?.errors && isValidCustomContentId(response?.id)) {
      return response as ICustomContentResponseBodyV2;
    }
    const errorsArr = Array.isArray(response?.errors) ? response.errors : undefined;
    const detail = errorsArr
      ? JSON.stringify(errorsArr).substring(0, 500)
      : `no id in response (id=${JSON.stringify(response?.id)})`;
    // Real HTTP status and Atlassian trace id of the failed write (no user
    // content), so a refusal can be traced with Atlassian.
    const meta = responseMetaOf(response);
    trackEvent(`${op}_custom_content_no_id`, `${op}_custom_content_no_id`, 'error', {
      error_message: detail,
      response_http_status: meta?.http_status,
      trace_id: meta?.trace_id,
      trace_header: meta?.trace_header,
    });
    const err: any = new Error(`${op}CustomContentV2: save returned no usable customContentId: ${detail}`);
    err.responseHttpStatus = meta?.http_status;
    err.traceId = meta?.trace_id;
    err.traceHeader = meta?.trace_header;
    // Surface the Atlassian error envelope on the thrown Error so downstream
    // telemetry (buildStructuredErrorProps) and recovery routing
    // (saveCustomContentV2's 404 create-fallback) can read the real status/code
    // instead of logging http_status='unknown'. The body comes back HTTP-200
    // with an { errors: [...] } array, so the status is not on any HTTP error.
    const first = errorsArr?.[0];
    if (first) {
      err.status = first.status;
      err.code = first.code;
    }
    err.responseErrors = errorsArr;
    // Create-time 404 classification (see saveFailureDiagnosis.ts): the bare
    // `"title":"Not Found"` envelope is Confluence's permission-masked refusal,
    // the descriptive container title is an unresolvable page id. Editors read
    // this to decide whether a probe + a permission-specific message is due.
    if (op === 'create') {
      err.errorShape = classifyCreateNotFound(err);
    }
    throw err;
  }

  private isVersionConflict(error: any): boolean {
    const msg = String(error?.message || error?.responseText || JSON.stringify(error));
    return msg.includes('Version must be incremented');
  }

  private buildStructuredErrorProps(error: any): { error_message: string; http_status?: number; error_code?: string } {
    return {
      // A message, else the raw response text, else errorMessage() (allowlisted
      // diagnostic fields of a message-less object, never "[object Object]").
      error_message: error?.message || error?.responseText
        ? String(error.message || error.responseText).slice(0, ERROR_MESSAGE_MAX)
        : errorMessage(error),
      // Omitted when unknown (rule N8, docs/analytics/property-naming.md), never the string 'unknown'.
      ...httpStatusProp(error),
      // Atlassian error envelope code (e.g. INVALID_REQUEST_BODY, NOT_FOUND),
      // surfaced by assertSavedCustomContent. Lets the update_custom_content_error
      // dashboard segment failure classes without regex on error_message — the
      // 400-trashed vs 404-missing split was previously invisible because both
      // logged http_status='unknown'.
      error_code: error?.code || error?.errorCode || undefined,
    };
  }

  // The Confluence v2 custom-content UPDATE endpoint accepts EXACTLY ONE value
  // for `status`: `current`. (Verified live 2026-08 on staging — the rejection
  // body reads "CustomContentUpdateAllowedStatus is one of [CURRENT]"; both
  // `trashed` AND `draft` are rejected with 400 INVALID_REQUEST_BODY.) A macro
  // whose backing custom content has been moved to Confluence trash reports
  // status `trashed`, and echoing that back verbatim on the PUT made the save
  // fail so the edit could never persist and every retry re-failed. Always send
  // `current`, which for a trashed record also un-trashes it and lands the edit.
  // See the 2026-08 update_custom_content_error incident (issue #500; 124 errors,
  // one stuck enterprise user).
  private normalizeUpdatableStatus(_status: string | undefined): 'current' {
    return 'current';
  }

  private sanitizeCustomContentBody(content: Diagram): Diagram {
    const body = { ...(content as any) };
    delete body.recoveredFromOrphan;
    delete body.recoveredFromOrphanId;
    delete body.legacyLoadBlocked;
    delete body.loadError;
    // Editor-session state: which surface asked for this diagram's type. It
    // answers a question that only exists while the editor is open, so writing
    // it into the stored body would put a permanent flag on customer content to
    // record a decision made once, seconds earlier.
    delete body.typeRequested;
    // Set once at creation, by createCustomContentV2. Any later save clears it,
    // which is what ends the viewer's always-visible Edit button.
    delete body.titleDraftPristine;

    // Pasted rich text carries U+00A0 into mermaidCode, which mermaid's newer
    // grammars reject on every later render. Normalise at the persistence
    // boundary so a save always stores parseable source; the renderer repeats
    // the normalisation for bodies written before this existed.
    if (typeof body.mermaidCode === 'string') {
      body.mermaidCode = normalizeMermaidWhitespace(body.mermaidCode);
    }

    // Legacy graph records used `compressed: true` with an LZUTF8 graphXml
    // body. DrawIO saves now emit plain XML, so persisting a stale true flag
    // makes the next load try to decompress non-compressed XML.
    if (
      body.diagramType === DiagramType.Graph
      && typeof body.graphXml === 'string'
      && body.graphXml.trimStart().startsWith('<')
    ) {
      delete body.compressed;
    }

    return body as Diagram;
  }

  async updateCustomContentV2(content: ICustomContentV2, newBody: Diagram): Promise<ICustomContentResponseBodyV2> {
    let newVersionNumber = 1;
    const sanitizedBody = this.sanitizeCustomContentBody(newBody);

    if (content.version?.number) {
      newVersionNumber += content.version?.number
    }
    // Must provide at most one of [spaceId, pageId, blogPostId, or customContentId]
    const buildData = (versionNumber: number) => ({
      "id": content.id,
      "type": content.type,
      "status": this.normalizeUpdatableStatus(content.status),
      "pageId": content.pageId,
      "title": sanitizedBody.title || content.title,
      "body": {
        "value": JSON.stringify(sanitizedBody),
        "representation": "raw"
      },
      "version": {
        "number": versionNumber
      },
      [WRITE_CONTAINER_ID]: customContentContainerId(content),
    });

    try {
      const response = await this.request(`/api/v2/custom-content/${content.id}`, 'PUT', buildData(newVersionNumber));
      const saved = this.assertSavedCustomContent(response, 'update');
      trackEvent(JSON.stringify(content.id), 'update_custom_content', 'info');
      return saved;
    } catch (error) {
      if (this.isVersionConflict(error)) {
        trackEvent('save_conflict_retry', 'save_conflict_retry', 'info', { content_id: String(content.id) });
        const fresh = await this.request(`/api/v2/custom-content/${content.id}?body-format=raw`);
        const freshVersion = (fresh?.version?.number || 0) + 1;
        try {
          const retryResponse = await this.request(`/api/v2/custom-content/${content.id}`, 'PUT', buildData(freshVersion));
          const savedRetry = this.assertSavedCustomContent(retryResponse, 'update');
          trackEvent(JSON.stringify(content.id), 'update_custom_content', 'info');
          return savedRetry;
        } catch (retryError) {
          trackEvent('update_custom_content_error', 'update_custom_content_error', 'error', this.buildStructuredErrorProps(retryError));
          throw retryError;
        }
      }
      trackEvent('update_custom_content_error', 'update_custom_content_error', 'error', this.buildStructuredErrorProps(error));
      throw error;
    }
  }

  /**
   * ADR-0013 background sync of an edit: one PUT at exactly `versionNumber`,
   * with NO conflict retry. updateCustomContentV2 resolves a version conflict
   * by refetching and overwriting, which would put an old local copy over
   * someone else's newer publish; here a conflict is thrown with
   * `isVersionConflict: true` and the caller keeps the local copy.
   */
  async putCustomContentAtVersion(current: ICustomContentV2, newBody: Diagram, versionNumber: number): Promise<ICustomContentResponseBodyV2> {
    const sanitizedBody = this.sanitizeCustomContentBody(newBody);
    const data = {
      id: current.id,
      type: current.type,
      status: this.normalizeUpdatableStatus(current.status),
      pageId: current.pageId,
      title: sanitizedBody.title || current.title,
      body: { value: JSON.stringify(sanitizedBody), representation: 'raw' },
      version: { number: versionNumber },
      [WRITE_CONTAINER_ID]: customContentContainerId(current),
    };
    try {
      const response = await this.request(`/api/v2/custom-content/${current.id}`, 'PUT', data);
      return this.assertSavedCustomContent(response, 'update');
    } catch (error: any) {
      if (this.isVersionConflict(error) && error && typeof error === 'object') {
        try { error.isVersionConflict = true; } catch { /* frozen */ }
      }
      throw error;
    }
  }

  /** Raw v2 custom content (with version and pageId), or the error envelope. */
  async getCustomContentRawById(id: string): Promise<any> {
    return this.request(`/api/v2/custom-content/${encodeURIComponent(id)}?body-format=raw`);
  }

  async getCustomContentByIdV2(id: string, opts?: LoadCustomContentOpts): Promise<ICustomContentV2 | undefined> {
    const customContent = await this.request(`/api/v2/custom-content/${id}?body-format=raw`);
    return this.parseCustomContentByIdV2Response(id, customContent, opts);
  }

  /**
   * False only when the custom content is a definitive 404 (not_found) — i.e.
   * the viewer's GET-by-id will fail to render it. The embed picker lists docs
   * from the SEARCH index, which can surface ORPHANED content whose parent page
   * was deleted: still present in the eventually-consistent index (pickable +
   * previewable), but 404 on GET-by-id because the parent no longer exists. This
   * lets the embed save block persisting such an unrenderable reference.
   * Fail-OPEN on transient/other errors (5xx, network, 403) so a hiccup never
   * blocks a genuinely valid save.
   */
  async isCustomContentFetchableV2(id: string): Promise<boolean> {
    const { status } = await this.fetchCustomContentByIdV2WithStatus(id);
    return status !== 'not_found';
  }

  // ZEN-1170 Defect 2b. Distinguish "the CC genuinely doesn't exist" (404 /
  // NOT_FOUND) from "the request failed for some other reason" (403, 5xx,
  // malformed response, thrown). Recovery is only safe in the first case —
  // probing and rewriting a sibling on top of a transient failure would
  // cause false repairs. Returns a structured result so the loader can
  // decide whether to probe.
  private async fetchCustomContentByIdV2WithStatus(id: string, opts?: LoadCustomContentOpts): Promise<{
    customContent: ICustomContentV2 | undefined;
    status: 'ok' | 'not_found' | 'other_error';
    errorDetail?: string;
    // Richer diagnostics threaded through to the load-failed support payload
    // (see viewerLoadOutcome.mapCustomContentLoadError). httpStatus / errorCode
    // come from the Atlassian error envelope; errorClass distinguishes a thrown
    // request, a structured { errors: [...] } body, and a malformed response.
    httpStatus?: number;
    errorCode?: string;
    errorClass?: 'thrown' | 'structured' | 'malformed';
    // Thrown only: the rejection's name and scrubbed message. A thrown fetch
    // with no status (network failure, host bridge rejection) is otherwise
    // indistinguishable in telemetry.
    errorName?: string;
    errorMessage?: string;
  }> {
    let rawResponse: any;
    try {
      rawResponse = await renderPerf.time('cc_fetch', () =>
        this.request(`/api/v2/custom-content/${id}?body-format=raw`));
    } catch (e: any) {
      const httpStatus =
        typeof e?.status === 'number' ? e.status
        : typeof e?.statusCode === 'number' ? e.statusCode
        : typeof e?.xhr?.status === 'number' ? e.xhr.status
        : undefined;
      return {
        customContent: undefined,
        status: 'other_error',
        errorDetail: e?.message ? String(e.message) : String(e),
        httpStatus,
        errorClass: 'thrown',
        ...(() => {
          const { name, message } = describeThrownFetchError(e);
          return { errorName: name, errorMessage: message };
        })(),
      };
    }
    const errors = rawResponse?.errors;
    if (Array.isArray(errors) && errors.length > 0) {
      const { status, httpStatus, errorCode } = classifyCustomContentErrors(errors);
      // Telemetry for non-success shapes preserved from the legacy parsing path.
      trackEvent(String(id), 'load_custom_content_v2_missing', 'warning', {
        load_status: status,
        error_class: 'structured',
        http_status: httpStatus,
        error_code: errorCode,
        ...this.hostPageTelemetry(),
      });
      return {
        customContent: undefined,
        status,
        errorDetail: JSON.stringify(errors),
        httpStatus,
        errorCode,
        errorClass: 'structured',
      };
    }
    if (!rawResponse?.body?.raw?.value) {
      // Truthy response but no parseable body — unexpected shape, not a 404.
      trackEvent(String(id), 'load_custom_content_v2_missing', 'warning', {
        load_status: 'other_error',
        error_class: 'malformed',
        ...this.hostPageTelemetry(),
      });
      return {
        customContent: undefined,
        status: 'other_error',
        errorDetail: 'malformed_or_empty_response',
        errorClass: 'malformed',
      };
    }
    const parsed = await this.parseCustomContentByIdV2Response(id, rawResponse, opts);
    return {
      customContent: parsed,
      status: parsed ? 'ok' : 'other_error',
      errorClass: parsed ? undefined : 'malformed',
    };
  }

  // The page the macro is rendered on, for load_custom_content_v2_missing.
  // Read synchronously from the Forge context (no extra request on a failure
  // path); omitted when the context has no usable page id (e.g. a draft).
  private hostPageTelemetry(): { page_id?: string } {
    const pageId = forgeGlobal.forgeContext?.extension?.content?.id ?? this.currentPageId;
    return isUsablePageId(pageId) ? { page_id: String(pageId) } : {};
  }

  private async parseCustomContentByIdV2Response(id: string, customContent: any, opts?: LoadCustomContentOpts): Promise<ICustomContentV2 | undefined> {
    // forgeRequest returns the parsed JSON body regardless of HTTP status —
    // a 404 surfaces as { errors: [{ status: 404, code: 'NOT_FOUND', … }] }
    // (truthy but missing body.raw.value). Previously the next line crashed
    // with TypeError → viewer iframe collapsed to 0 height (ZEN-1170). Treat
    // any non-success shape as "not found" so callers fall through to
    // NULL_DIAGRAM / fallback paths instead of vanishing.
    const rawValue = customContent?.body?.raw?.value;
    if (!rawValue || customContent?.errors) {
      const errors = customContent?.errors;
      const structured = Array.isArray(errors) && errors.length > 0;
      const { status, httpStatus, errorCode } = structured
        ? classifyCustomContentErrors(errors)
        : { status: 'other_error' as const, httpStatus: undefined, errorCode: undefined };
      trackEvent(String(id), 'load_custom_content_v2_missing', 'warning', {
        load_status: status,
        error_class: structured ? 'structured' : 'malformed',
        ...(structured ? { http_status: httpStatus, error_code: errorCode } : {}),
        ...this.hostPageTelemetry(),
      });
      return undefined;
    }
    renderPerf.markContentPageId(customContent?.pageId);
    let diagram = JSON.parse(rawValue);
    diagram.source = DataSource.CustomContent;
    try {
      trackSamplePageViewed(diagram, this.isDisplayMode());
    } catch {
      // Telemetry only; never blocks the load.
    }

    const containerId = customContentContainerId(customContent);
    const verdict = opts?.copyCheckMode === 'cross-page-only'
      ? await this.detectCrossPageCopy(containerId)
      : await this.detectCopy(id, containerId);
    diagram.isCopy = verdict.isCopy;
    diagram.copyReason = verdict.copyReason;
    if (verdict.isCopy) {
      console.warn(`Detected copied macro - ID: ${id}, reason: ${verdict.copyReason}, Source page: ${customContent?.pageId}`);
    }
    diagram.id = id;
    let assign = <unknown>Object.assign({}, customContent, {value: diagram});
    return <ICustomContentV2>assign;
  }

  /**
   * Zero-network half of the copy check: cross-page detection needs only the
   * hosting page id (already in the Forge context) and the custom content's
   * own pageId — no ADF fetch. Comparison semantics mirror detectCopy
   * verbatim (both-present guard from issue #80, String coercion).
   */
  async detectCrossPageCopy(
    ccPageId: string | number | undefined,
  ): Promise<{ isCopy: boolean; copyReason?: 'cross-page' }> {
    const pageId = await this._page.getPageId();
    if (pageId && ccPageId && pageId !== String(ccPageId)) {
      trackEvent('cross_page', 'duplication_detect', 'warning');
      return { isCopy: true, copyReason: 'cross-page' };
    }
    return { isCopy: false };
  }

  /**
   * Count macros on the current page whose config references `id`. Matches
   * both param shapes: Forge bare-string customContentId and Connect-era
   * {value} objects. One full-page ADF GET.
   *
   * Returns `undefined` when that GET failed — the page ADF is unreadable, so
   * the answer is UNKNOWN, not zero. The Edit dup gate (model/editDupGate.ts)
   * depends on that distinction: AtlasPage historically swallowed every fetch
   * error into an empty macro list, which the gate would read as "no
   * duplicates on this page" and wave a shared-id macro straight into the
   * editor — the exact silent fork it exists to stop.
   */
  /**
   * The customContentIds this page's macros reference, in document order, or
   * `undefined` when the page ADF could not be read. One ADF GET for the whole
   * page — see AtlasPage.referencedCustomContentIds for why the byline needs the
   * ordered form rather than N countMacrosReferencing calls.
   */
  async referencedCustomContentIds(): Promise<string[] | undefined> {
    return this._page.referencedCustomContentIds();
  }

  async countMacrosReferencing(id: string): Promise<number | undefined> {
    return this._page.countMacrosOrUnknown((m) => {
      //TODO: filter by macro type
      const macroCustomContentId = m?.customContentId;
      return (typeof macroCustomContentId === 'string'
        ? macroCustomContentId
        : macroCustomContentId?.value) === id;
    });
  }

  /**
   * The full ADF copy-scan: one full-page ADF GET via _page.countMacros plus
   * the cross-page comparison. Runs blocking for edit/config surfaces (its
   * verdict guards the save-fork path) and for callers that pass no
   * copyCheckMode. Reports the `adf_scan` timing on macro_viewed.
   */
  async detectCopy(
    id: string,
    ccPageId: string | number | undefined,
  ): Promise<{ isCopy: boolean; copyReason?: 'cross-page' | 'same-page-duplicate' }> {
    return renderPerf.time('adf_scan', async () => {
      // An unreadable page ADF keeps this path's historical behaviour —
      // assume no same-page duplicate (cross-page detection below is
      // unaffected, it needs no ADF). Only the Edit gate acts on the
      // unknown, because only it is making a data-loss decision.
      const count = (await this.countMacrosReferencing(id)) ?? 0;
      console.debug(`Found ${count} macros on page`);
      const pageId = await this._page.getPageId();
      // Require both sides present — undefined pageId on the custom content
      // previously caused a false-positive isCopy=true (issue #80).
      const isCrossPageCopy = !!(pageId && ccPageId && pageId !== String(ccPageId));
      if (isCrossPageCopy) {
        trackEvent('cross_page', 'duplication_detect', 'warning');
      }
      if (count > 1) {
        trackEvent('same_page', 'duplication_detect', 'warning');
      }
      if (isCrossPageCopy || count > 1) {
        return { isCopy: true, copyReason: isCrossPageCopy ? 'cross-page' as const : 'same-page-duplicate' as const };
      }
      return { isCopy: false };
    });
  }

  // ZEN-1170 read-only probe. When a viewer's customContentId can no longer
  // be loaded (404, deleted, restricted) we list the host page's own
  // custom-content children and look for one whose stored `body.id` equals
  // the orphan id — that's the surviving sibling created by the historical
  // cross-page-copy → dedupe flow. The result is reported to Mixpanel so we
  // can estimate fleet-wide recoverability before shipping any auto-repair.
  //
  // No writes. No state changes. Safe to call from any viewer entry.
  async probeOrphanRecovery(
    pageId: string,
    orphanId: string,
  ): Promise<{
    recoverable: boolean | 'probe_failed';
    candidateCount: number;
    pageChildrenTotal: number;
    candidateIds?: string[];
    truncated?: boolean;
    probeError?: string;
    /** Set when the outcome came from orphanRecoveryMemo, not a live listing. */
    fromMemo?: true;
  }> {
    // The Forge save path stores everything under one type, but historical
    // (Connect-era) graph custom content still lives under the dedicated
    // `zenuml-content-graph` type — so a graph macro whose orphan survivor
    // was created back then is invisible to a sequence-typed listing. Probe
    // both lite/full types; diagramly only has its own single type.
    const limit = 250;
    const typesToProbe = forgeGlobal.isDiagramly
      ? [this.customContentType('gpt-custom-content-key')]
      : [
          this.customContentType('zenuml-content-sequence'),
          this.customContentType('zenuml-content-graph'),
        ];
    try {
      // A blog post is not addressable under /pages: /pages/{blogId}/custom-content
      // answers 404 NOT_FOUND ("Could not find page with id ..."), so every
      // orphan on a blog post read as probe_failed and was never recovered.
      // Same switch as diagnoseCreateNotFound and getAttachmentsV2.
      const collection = this._isBlogPostHost() && String(pageId) === String(await this._getCurrentPageId())
        ? 'blogposts'
        : 'pages';
      const responses = await Promise.all(
        typesToProbe.map(t =>
          this.request(`/api/v2/${collection}/${pageId}/custom-content?type=${encodeURIComponent(t)}&body-format=raw&limit=${limit}`),
        ),
      );
      const errored = responses.find(r => r?.errors);
      if (errored) {
        return {
          recoverable: 'probe_failed',
          candidateCount: 0,
          pageChildrenTotal: 0,
          probeError: JSON.stringify(errored.errors),
        };
      }
      const candidateIds: string[] = [];
      let pageChildrenTotal = 0;
      let truncated = false;
      for (const response of responses) {
        const results: Array<any> = Array.isArray(response?.results) ? response.results : [];
        pageChildrenTotal += results.length;
        if (results.length >= limit && response?._links?.next) {
          truncated = true;
        }
        for (const child of results) {
          const rawValue = child?.body?.raw?.value;
          if (!rawValue) continue;
          try {
            const body = JSON.parse(rawValue);
            if (body?.id && String(body.id) === String(orphanId) && child?.id) {
              candidateIds.push(String(child.id));
            }
          } catch {
            // malformed body — counted in total but not as a match
          }
        }
      }
      return {
        recoverable: candidateIds.length > 0,
        candidateCount: candidateIds.length,
        pageChildrenTotal,
        ...(candidateIds.length > 0 && { candidateIds }),
        ...(truncated && { truncated: true }),
      };
    } catch (e: any) {
      return {
        recoverable: 'probe_failed',
        candidateCount: 0,
        pageChildrenTotal: 0,
        probeError: e?.message ? String(e.message) : String(e),
      };
    }
  }

  // Lite byline modal: the page's diagram custom-content children, raw.
  //
  // Deliberately thin — it returns the REST responses untouched (including
  // error-shaped ones) and leaves every interpretation to
  // utils/byline/pageDiagrams.ts, which is pure and unit-tested against the
  // malformed bodies that occur in real customer data.
  //
  // Reads only. The byline item renders on every page, including pages with no
  // diagram at all, so the empty result is the expected common case, not a
  // failure. `Promise.all` over the two Lite content types mirrors
  // probeOrphanRecovery: graph macros stored under the Connect-era
  // `zenuml-content-graph` type are invisible to a sequence-typed listing.
  async listPageDiagramContents(pageId: string): Promise<Array<any>> {
    const limit = 100;
    const types = customContentTypesForVariant().map(t => this.customContentType(t));
    // Every mapped promise already has its own .catch (below), so Promise.all
    // itself can never reject here — no outer try/catch needed.
    return await Promise.all(
      types.map(t =>
        this.request(
          `/api/v2/pages/${pageId}/custom-content?type=${encodeURIComponent(t)}&body-format=raw&limit=${limit}`,
        ).catch(e => ({ errors: [{ title: e?.message ? String(e.message) : String(e) }] })),
      ),
    );
  }

  // ZEN-1170 Defect 2b. Read-OR-recover for the macro's referenced CC.
  // - On happy path: returns the requested CC, no recovery marker.
  // - When the requested CC 404s AND the page has exactly one custom-content
  //   child whose body.id matches the orphan id: fetch that child and return
  //   it with `recoveredFromOrphanId` set, so callers can render/edit/save
  //   against the surviving sibling. Ambiguous matches (>1 candidates) are
  //   intentionally not auto-recovered.
  // - Other direct-fetch failures (403, 5xx, malformed, thrown) do NOT
  //   trigger recovery: a transient error must not allow a sibling to be
  //   picked and (in config surface) later rewrite the macro XML. The
  //   `direct_fetch_status` is included in the result so callers / tests
  //   can verify the gate.
  async loadCustomContentWithOrphanRecovery(
    pageId: string | undefined,
    customContentId: string,
    opts?: LoadCustomContentOpts,
  ): Promise<{
    customContent: ICustomContentV2 | undefined;
    recoveredFromOrphanId?: string;
    probeResult?: Awaited<ReturnType<ApWrapper2['probeOrphanRecovery']>>;
    directFetchStatus?: 'ok' | 'not_found' | 'other_error';
    directFetchHttpStatus?: number;
    directFetchErrorCode?: string;
    directFetchErrorClass?: 'thrown' | 'structured' | 'malformed';
    directFetchErrorName?: string;
    directFetchErrorMessage?: string;
  }> {
    // conf-app#320: a macro whose stored customContentId is the string
    // "undefined"/"null"/empty (a broken save writeback) can never resolve.
    // Skip the doomed GET /custom-content/undefined — it never returns a clean
    // 404, so the probe would be skipped anyway — and report not_found so the
    // caller falls through to the uuid legacy fallback exactly as for a missing id.
    if (!isValidCustomContentId(customContentId)) {
      return { customContent: undefined, directFetchStatus: 'not_found' };
    }
    // opts (copyCheckMode) is only threaded to the DIRECT fetch — the
    // orphan-recovery re-fetch below (getCustomContentByIdV2) keeps the full
    // check since recovery is rare and its copy semantics must stay exact.
    const direct = await this.fetchCustomContentByIdV2WithStatus(customContentId, opts);
    if (direct.status === 'ok' && direct.customContent) {
      return { customContent: direct.customContent, directFetchStatus: 'ok' };
    }
    // Carry the direct-fetch diagnostics onto every no-content return so the
    // load-failed support payload can report the real HTTP status / code /
    // class instead of "(unknown)".
    const directDiagnostics = {
      directFetchHttpStatus: direct.httpStatus,
      directFetchErrorCode: direct.errorCode,
      directFetchErrorClass: direct.errorClass,
      directFetchErrorName: direct.errorName,
      directFetchErrorMessage: direct.errorMessage,
    };
    if (direct.status !== 'not_found') {
      // Transient / 403 / 5xx / malformed — refuse to probe. Probing here
      // could surface a sibling for a CC that's only briefly unavailable
      // and (in config surface) later cause an incorrect macro XML rewrite.
      return { customContent: undefined, directFetchStatus: direct.status, ...directDiagnostics };
    }
    if (!pageId) {
      return { customContent: undefined, directFetchStatus: 'not_found', ...directDiagnostics };
    }

    // A browser that already probed this orphan on this page skips the two
    // listings (orphanRecoveryMemo.ts). A remembered sibling is still fetched,
    // and forgotten if that fetch fails, so a deleted sibling falls back to a
    // live probe on the same load.
    const memo = recallOrphanOutcome(String(pageId), String(customContentId));
    if (memo?.recoveredId) {
      const remembered = await this.getCustomContentByIdV2(memo.recoveredId);
      if (remembered) {
        return {
          customContent: remembered,
          recoveredFromOrphanId: customContentId,
          probeResult: {
            recoverable: true,
            candidateCount: 1,
            pageChildrenTotal: 0,
            candidateIds: [memo.recoveredId],
            fromMemo: true,
          },
          directFetchStatus: 'not_found',
          ...directDiagnostics,
        };
      }
      forgetOrphanOutcome(String(pageId), String(customContentId));
    } else if (memo) {
      return {
        customContent: undefined,
        probeResult: { recoverable: false, candidateCount: 0, pageChildrenTotal: 0, fromMemo: true },
        directFetchStatus: 'not_found',
        ...directDiagnostics,
      };
    }

    const probeResult = await this.probeOrphanRecovery(pageId, customContentId);
    if (probeResult.recoverable === false && !probeResult.truncated) {
      rememberOrphanOutcome(String(pageId), String(customContentId), { recoveredId: null });
    }
    // Refuse recovery when the listing was truncated: a single match on the
    // first page is not globally unambiguous if additional pages exist. Auto-
    // repair against a non-unique sibling would silently rewrite the macro XML
    // to the wrong custom content id. Surface via telemetry instead.
    if (
      probeResult.truncated ||
      probeResult.recoverable !== true ||
      probeResult.candidateCount !== 1 ||
      !probeResult.candidateIds?.[0]
    ) {
      return { customContent: undefined, probeResult, directFetchStatus: 'not_found', ...directDiagnostics };
    }
    const recoveredId = probeResult.candidateIds[0];
    const recovered = await this.getCustomContentByIdV2(recoveredId);
    if (!recovered) {
      return { customContent: undefined, probeResult, directFetchStatus: 'not_found', ...directDiagnostics };
    }
    rememberOrphanOutcome(String(pageId), String(customContentId), { recoveredId: String(recoveredId) });
    return {
      customContent: recovered,
      recoveredFromOrphanId: customContentId,
      probeResult,
      directFetchStatus: 'not_found',
      ...directDiagnostics,
    };
  }

  // ZEN-1170 Defect 1 sibling: cross-page-paste recovery.
  //
  // Connect-era macros stored only {uuid, updatedAt} in macro params — no
  // `customContentId` — because the diagram body was looked up via uuid against
  // content properties. After Forge-from-Connect migration those params were
  // preserved verbatim, so any such macro that was never re-edited still has
  // no customContentId today. When the macro is then copy-pasted to a new
  // page, the destination page's macro params are a frozen {uuid, updatedAt}
  // pair AND the destination page has no zenuml-graph-macro-<uuid>-body
  // property either (content properties don't follow a macro paste) — so
  // Defect 1's content-property fallback also misses. The data however does
  // survive as a CustomContent on the SOURCE page, titled with the uuid.
  //
  // This fallback resolves the diagram by exact title match on the uuid,
  // across the legacy custom-content types. Returns the most recent matching
  // content shaped like getCustomContentByIdV2 — including cross-page copy
  // detection — so it slots into the same downstream flow.
  //
  // Confirmed reproducible 2026-05-25 on a real customer page: 27 distinct
  // CC records share one uuid title (a Connect-era save flow wrote a new
  // record each save); limit=250 fetches them all in a single page and the
  // in-memory sort by version.createdAt picks the most recent.
  async findLegacyCustomContentByUuid(uuid: string): Promise<ICustomContentV2 | undefined> {
    if (!uuid) return undefined;
    const types = customContentTypesForVariant();
    try {
      // Use CQL exact-title search. The V2 `/api/v2/custom-content?title=...`
      // query param is silently IGNORED by the platform — verified 2026-05-27
      // on whimet4 (1000+ CCs, the matching record was beyond limit=250 and
      // never returned regardless of the title= value). The customer's case
      // (2026-05-25) only worked by luck because their 27 matching CCs all
      // landed inside the first 250 unsorted results. CQL is permission-
      // scoped server-side (a CC the user can't see won't appear) and
      // returns content metadata only — body must be fetched separately.
      const typeClause = types.map(t => `type = "${this.customContentType(t)}"`).join(' OR ');
      const cql = `(${typeClause}) AND title = "${uuid}"`;
      const search: any = await forgeRequest(`/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=250`);
      const ids: string[] = (search?.results || [])
        .map((r: any) => r?.content?.id)
        .filter((id: any): id is string => typeof id === 'string' && !!id);
      if (ids.length === 0) return undefined;

      // Fetch body for each candidate in parallel. N is usually 1, can be
      // higher in legacy save-creates-new-each-time scenarios (customer
      // case 2026-05-25 had 27 CCs sharing one uuid). Tolerate per-id
      // failures so one 403 doesn't poison the whole recovery.
      const bodies = await Promise.all(ids.map((id: string) =>
        this.request(`/api/v2/custom-content/${id}?body-format=raw`).catch(() => undefined),
      ));

      let best: any | undefined;
      let bestWhen = 0;
      for (const cc of bodies) {
        if (!cc || cc?.title !== uuid) continue;
        const rawValue = cc?.body?.raw?.value;
        if (!rawValue) continue;
        let parsed: any;
        try { parsed = JSON.parse(rawValue); } catch { continue; }
        if (!parsed?.diagramType) continue;
        const when = new Date(cc?.version?.createdAt || 0).getTime();
        if (!best || when > bestWhen) {
          best = cc;
          bestWhen = when;
        }
      }
      if (!best) return undefined;

      const diagram = JSON.parse(best.body.raw.value);
      diagram.source = DataSource.CustomContent;
      diagram.id = best.id;

      const currentPageId = await this._page.getPageId();
      if (currentPageId && best.pageId && String(currentPageId) !== String(best.pageId)) {
        diagram.isCopy = true;
        diagram.copyReason = 'cross-page';
        trackEvent('cross_page', 'duplication_detect', 'warning');
      } else {
        diagram.isCopy = false;
        diagram.copyReason = undefined;
      }

      return Object.assign({}, best, { value: diagram }) as ICustomContentV2;
    } catch (e: any) {
      console.error('findLegacyCustomContentByUuid', e);
      trackEvent(errorMessage(e, 200), 'find_legacy_custom_content_by_uuid', 'error');
      return undefined;
    }
  }

  // Number of diagram custom contents the user can see on the site, capped at
  // `limit` (one v1 CQL search, no body fetches). Used by the share prompt to
  // tell a small site from a large one. Throws on failure so the caller can
  // decline instead of guessing.
  async countSiteDiagramsUpTo(limit: number): Promise<number> {
    const typeClause = customContentTypesForVariant().map(t => `type = "${this.customContentType(t)}"`).join(' OR ');
    const cql = `(${typeClause})`;
    const search: any = await forgeRequest(`/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${limit}`);
    return Array.isArray(search?.results) ? search.results.length : 0;
  }

  // Title of a page and its absolute web URL, for the share message. The v2
  // envelope carries _links.base + _links.webui regardless of body format.
  async getPageTitleAndUrl(pageId: string): Promise<{ title: string; url: string }> {
    const page: any = await this.request(`/api/v2/pages/${encodeURIComponent(pageId)}`);
    const base = page?._links?.base;
    const webui = page?._links?.webui;
    let url = base && webui ? `${base}${webui}` : '';
    if (!url) {
      const origin = new URL(await this._getCurrentPageUrl()).origin;
      url = `${origin}/wiki/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}`;
    }
    return { title: String(page?.title ?? ''), url };
  }

  // The `title` and `diagramType` of a custom content's raw JSON body ('' when absent).
  async getDiagramBodyInfo(contentId: string): Promise<{ title: string; diagramType: string }> {
    const cc = await this.getCustomContentRawV2(contentId);
    const raw = cc?.body?.raw?.value;
    if (!raw) return { title: '', diagramType: '' };
    try {
      const body = JSON.parse(raw);
      return {
        title: typeof body?.title === 'string' ? body.title : '',
        diagramType: typeof body?.diagramType === 'string' ? body.diagramType : '',
      };
    } catch {
      return { title: '', diagramType: '' };
    }
  }

  async getCustomContentVersionBeforeDate(id: string, date: string): Promise<ICustomContentV2 | undefined> {
    const customContent = await this.getCustomContentRawV2(id, 'include-versions=true');
    const descendingVersions = customContent?.versions?.results.sort((a, b) => b.number - a.number);
    const version = descendingVersions?.find(v => new Date(v.createdAt) < new Date(date)) || descendingVersions?.[descendingVersions.length - 1];
    const customContentVersion = await this.getCustomContentRawV2(id, `version=${version?.number}&body-format=raw`);
    let diagram = JSON.parse(customContentVersion?.body?.raw?.value || '{}');
    diagram.source = DataSource.CustomContent;
    diagram.id = id;
    let assign = <unknown>Object.assign({}, customContent, {value: diagram});
    return <ICustomContentV2>assign;
  }

  async getCustomContentForCurrentPage(customContentId: string): Promise<ICustomContentV2 | undefined> {
    const pageId = await this._getCurrentPageId();
    
    //No pageId in the dashboard page
    if(pageId) {
      const page = await this.request(`/api/v2/pages/${pageId}`);

      if(page.status === 'historical') {
        const pageVersionCreatedAt = page.version.createdAt;
        trackEvent(`page created at ${pageVersionCreatedAt}`, 'view_historical_page', 'macro');
        
        return await this.getCustomContentVersionBeforeDate(customContentId, pageVersionCreatedAt);
      }
    }

    return await this.getCustomContentByIdV2(customContentId);
  }

  private async getCustomContentRawV2(id: string, query: string = 'body-format=raw'): Promise<ICustomContentResponseBodyV2 | undefined> {
    const url = `/api/v2/custom-content/${id}?${query}`;
    try {
      const response = await this.request(url);
      const customContent = response as ICustomContentResponseBodyV2;
      return customContent;
    } catch (e) {
      trackEvent(JSON.stringify(e), 'load_custom_content', 'error');
      // TODO: return a NullCustomContentObject
      return undefined;
    }
  }

  buildTypesClauseFilter(): string {
    const typeClause = (t: string) => `type="${this.customContentType(t)}"`;
    const typesClause = (a: Array<string>) => a.map(typeClause).join(' or ');
    return typesClause(customContentTypesForVariant());
  }

  async searchCustomContent(maxItems: number = SEARCH_CUSTOM_CONTENT_MAX_ITEMS): Promise<Array<ICustomContent>> {
    try {
      // Use the new Forge API to search custom content. Scope by the
      // variant's registered types — otherwise the v2 endpoint returns
      // ALL custom content visible to the user (across every installed app).
      //
      // The endpoint returns at most 250 records per call and pages with a
      // cursor in `_links.next`. Follow it, newest-modified first, up to
      // `maxItems`: on a site with more than 250 docs a single call returned
      // only the oldest 250 (default order is ascending id), so a new doc
      // never reached the AsyncAPI dashboard or the embed picker.
      const params = new URLSearchParams();
      customContentTypesForVariant().forEach(t => {
        params.append('type', this.customContentType(t));
      });
      params.append('sort', '-modified-date');
      params.append('limit', String(Math.min(SEARCH_CUSTOM_CONTENT_PAGE_SIZE, Math.max(1, maxItems))));
      params.append('body-format', 'raw');
      const firstUrl = `/wiki/api/v2/custom-content?${params.toString()}`;
      const { records, truncated, pages, partial } = await collectCustomContentPages(firstUrl, maxItems);
      // Parse the results similar to how getCustomContentByIdV2 works
      const results = records.map((customContent: any) => {
        let diagram;
        try {
          diagram = JSON.parse(customContent.body.raw.value);
        } catch (e) {
          console.warn('Failed to parse custom content body', e);
          return null;
        }
        
        diagram.source = DataSource.CustomContent;
        diagram.id = customContent.id;
        
        const assign = Object.assign({}, customContent, { value: diagram });
        return assign as ICustomContent;
      }).filter((item: ICustomContent) => item && item.value && item.value.diagramType);

      // Drop orphaned records whose parent page was deleted. The custom-content
      // SEARCH index is eventually-consistent and keeps listing content whose
      // parent page is gone; the viewer loads via GET-by-id, which 404s for
      // those — so offering one in the embed picker yields a silently-broken
      // macro. Bulk-check parent-page liveness and keep only the live ones.
      const live = await this.filterOrphanedByParentPage(results);

      // Paging facts ride on the existing event (no new event name, same volume).
      trackEvent(`found ${live.length} content in Forge mode`, 'searchCustomContent', 'info', {
        search_record_count: records.length,
        search_page_count: pages,
        is_search_truncated: truncated,
        is_search_partial: partial,
      });
      return live;
    } catch (e) {
      console.error('searchCustomContent', e);
      trackEvent(JSON.stringify(e), 'searchCustomContent', 'error');
      return [] as Array<ICustomContent>;
    }
  }

  /**
   * Remove custom content whose parent page no longer exists (deleted-parent
   * orphans — see keepLiveParentPageContent). One bulk /pages?id=… call per 250
   * unique parent ids (the v2 endpoint silently omits ids it can't return).
   * Fail-OPEN: on any error, return the list unfiltered — the embed save guard
   * (isCustomContentFetchableV2) is the safety net, and we must never blank the
   * whole picker on a transient hiccup.
   */
  private async filterOrphanedByParentPage(items: Array<ICustomContent>): Promise<Array<ICustomContent>> {
    const pageIds = [...new Set(
      items.map(i => (i as any).pageId).filter(Boolean).map(String),
    )];
    if (pageIds.length === 0) return items;

    const livePageIds = new Set<string>();
    try {
      for (let i = 0; i < pageIds.length; i += 250) {
        const qs = pageIds.slice(i, i + 250).map(id => `id=${encodeURIComponent(id)}`).join('&');
        const resp: any = await this.request(`/api/v2/pages?${qs}&limit=250`);
        (resp?.results || []).forEach((p: any) => { if (p?.id) livePageIds.add(String(p.id)); });
      }
    } catch (e) {
      console.warn('searchCustomContent: parent-page liveness check failed; returning unfiltered', e);
      return items;
    }
    return keepLiveParentPageContent(items as Array<ICustomContent & { pageId?: string }>, livePageIds);
  }

  // --- Agent Link discovery (design §S3/S4) --------------------------------
  //
  // Builds the CQL type clause for a set of requested logical diagram types,
  // intersected with the types this variant actually registers
  // (customContentTypesForVariant). Absent/empty/unmappable types -> all variant
  // types, so the clause is never empty (an empty `type=...` clause 400s).
  buildDiagramSearchTypesClause(types?: string[]): string {
    const variantKeys = customContentTypesForVariant();
    let keys = variantKeys;
    if (types && types.length > 0) {
      const wanted = new Set(
        types
          .map((t) => DIAGRAM_TYPE_TO_CONTENT_KEY[String(t).toLowerCase()])
          .filter((k): k is string => !!k),
      );
      const narrowed = variantKeys.filter((k) => wanted.has(k));
      if (narrowed.length > 0) keys = narrowed;
    }
    return keys.map((k) => `type="${this.customContentType(k)}"`).join(' or ');
  }

  // The single v1 CQL primitive the discovery tools compose (evidence:
  // U-cql-feasibility.md §4): type clause + optional body/title `text ~` +
  // optional `space`, recency-ordered. Pure string builder (no I/O) so the
  // injection-sanitization is unit-testable without a live Forge runtime. NB:
  // must go through v1 `/wiki/rest/api/search?cql=` — the v2 `title=` param is
  // silently ignored by the platform (confirmed 2026-05-27).
  buildDiagramSearchCql(opts: { query?: string; spaceKey?: string; types?: string[]; mine?: boolean }): string {
    const typesClause = this.buildDiagramSearchTypesClause(opts.types);
    const clauses: string[] = [`(${typesClause})`];
    // The viewer created or edited it (the app page's "My diagrams").
    if (opts.mine) clauses.push('contributor = currentUser()');
    const query = opts.query?.trim();
    if (query) {
      // Neutralize the CQL string-literal delimiters and operator chars so a
      // query term can't break out of the quoted `text ~ "..."` value.
      const safe = query.replace(/["\\]/g, ' ').replace(/[-:]/g, ' ').replace(/\s+/g, ' ').trim();
      if (safe) clauses.push(`text ~ "${safe}"`);
    }
    if (opts.spaceKey) {
      const safeSpace = opts.spaceKey.replace(/["\\]/g, '').trim();
      if (safeSpace) clauses.push(`space="${safeSpace}"`);
    }
    return `${clauses.join(' and ')} order by lastmodified desc`;
  }

  // Executes buildDiagramSearchCql against the v1 search endpoint, then enriches
  // each hit with the v2 body (the exact diagramType + pageId the search result
  // omits) — the same search-then-body-fetch shape findLegacyCustomContentByUuid
  // uses. Uses getCustomContentRawV2 (NOT getCustomContentByIdV2) on purpose:
  // the latter runs cross-page-copy detection against the CURRENT page, which
  // would fire a false `duplication_detect` event for every discovered hit that
  // lives on another page. Returns raw candidate hits; the caller (forgeBridge
  // executor) applies the exact-type / pageId post-filter + final limit.
  // `maxCandidates` caps the fetch + body-enrich fan-out.
  async searchDiagramsForge(opts: {
    query?: string;
    spaceKey?: string;
    types?: string[];
    maxCandidates?: number;
    mine?: boolean;
    withLastUpdater?: boolean;
  }): Promise<DiagramSearchHit[]> {
    try {
      const cql = this.buildDiagramSearchCql(opts);
      const limit = Math.max(1, Math.min(opts.maxCandidates ?? 25, 50));
      // expand=content.space is required — without it the v1 search response
      // omits content.space entirely, so every hit's spaceKey silently comes
      // back "" (confirmed live via curl during spot-check #3, 2026-07-09).
      const expand = opts.withLastUpdater ? 'content.space,content.history.lastUpdated' : 'content.space';
      const searchUrl = `/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=${limit}&expand=${expand}`;
      const search: any = await forgeRequest(searchUrl);
      const results: any[] = Array.isArray(search?.results) ? search.results : [];

      const hits = await Promise.all(
        results.map(async (r: any): Promise<DiagramSearchHit | null> => {
          const contentId = r?.content?.id;
          if (typeof contentId !== 'string' || !contentId) return null;
          const excerpt = cleanCqlExcerpt(r?.excerpt);
          const spaceKey = r?.content?.space?.key ?? r?.space?.key ?? '';
          const lastModified = r?.lastModified ?? r?.friendlyLastModified ?? '';
          // Body fetch for the exact diagramType + pageId; tolerate per-id
          // failures so one 403 doesn't poison the whole result set.
          const cc = await this.getCustomContentRawV2(contentId).catch(() => undefined);
          let diagramType = DiagramType.Unknown as string;
          const rawValue = cc?.body?.raw?.value;
          if (rawValue) {
            try {
              const parsed = JSON.parse(rawValue);
              if (parsed?.diagramType) diagramType = String(parsed.diagramType);
            } catch {
              // Non-JSON body — leave as Unknown, still return the row.
            }
          }
          return {
            contentId,
            title: cc?.title ?? r?.content?.title ?? r?.title ?? '',
            diagramType,
            spaceKey: String(spaceKey),
            pageId: cc?.pageId != null ? String(cc.pageId) : '',
            excerpt,
            lastModified: String(lastModified),
            ...(opts.withLastUpdater
              ? {
                  lastUpdatedBy: String(r?.content?.history?.lastUpdated?.by?.displayName ?? r?.content?.history?.lastUpdated?.by?.publicName ?? ''),
                  friendlyLastModified: String(r?.friendlyLastModified ?? ''),
                }
              : {}),
          };
        }),
      );

      const found = hits.filter((h): h is DiagramSearchHit => h !== null);
      trackEvent(`found ${found.length} diagrams`, 'searchDiagramsForge', 'info');
      return found;
    } catch (e) {
      console.error('searchDiagramsForge', e);
      trackEvent(JSON.stringify(e), 'searchDiagramsForge', 'error');
      return [];
    }
  }

  // Agent Link read (design §S2/S5). Reads a diagram's DSL + metadata by
  // contentId — for BOTH the bound diagram and a discovered hit. Uses the raw
  // v2 fetch (getCustomContentRawV2), NOT getCustomContentByIdV2 /
  // getCustomContentForCurrentPage, on purpose: those run cross-page-copy
  // detection against the CURRENT page, which for a discovery read of content
  // on ANOTHER page fires a false `duplication_detect` event (ZEN-1170 metric
  // pollution). Reading the CURRENT version (not a historical-page snapshot)
  // also aligns the read target with the write target — the agent edits current.
  // Returns undefined when the content isn't readable/parseable.
  async readDiagramForAgent(contentId: string): Promise<{
    contentId: string;
    diagramType: string;
    title: string;
    dsl: string;
    pageId?: string;
    version?: number;
  } | undefined> {
    const cc = await this.getCustomContentRawV2(contentId);
    const rawValue = cc?.body?.raw?.value;
    if (!cc || !rawValue) return undefined;
    let diagram: any;
    try {
      diagram = JSON.parse(rawValue);
    } catch {
      return undefined;
    }
    const diagramType = (diagram?.diagramType ?? DiagramType.Unknown) as DiagramType;
    return {
      contentId,
      diagramType: String(diagramType),
      title: cc.title ?? '',
      dsl: getCodeFromDiagram(diagram, diagramType),
      pageId: cc.pageId != null ? String(cc.pageId) : undefined,
      version: cc.version?.number,
    };
  }

  async saveCustomContentV2(customContentId: string, value: Diagram): Promise<ICustomContentResponseBodyV2> {
    let result;
    // ZEN-1170 Defect 2b: use status-aware fetch so the existence check
    // distinguishes a genuine 404 (legitimate "create new") from transient
    // failures (403, 5xx, malformed, thrown). Falling through to create on
    // a transient failure would orphan the user's edits when the macro
    // config still references the old CC id.
    const direct = await this.fetchCustomContentByIdV2WithStatus(customContentId);
    if (direct.status === 'other_error') {
      const err = new Error(
        `saveCustomContentV2: existence check for ${customContentId} failed: ${direct.errorDetail || 'unknown'}`,
      );
      trackEvent('save_existence_check_failed', 'save_existence_check_failed', 'error', {
        custom_content_id: customContentId,
        error_message: direct.errorDetail || '',
      });
      throw err;
    }
    const existing = direct.customContent;
    const pageId = await this._getCurrentPageId();
    const count = (await this._page.countMacros((m) => {
      return m?.customContentId === customContentId //new forge custom content
        || (typeof m?.customContentId === 'object' && m.customContentId?.value === customContentId);
    }));

    // ZEN-1170: UI/control-plane fields (recoveredFromOrphan, legacyLoadBlocked,
    // migratedFromLegacyContentProperty) are set by load paths to drive viewer
    // chrome and persistence-layer behavior. They must NEVER round-trip through
    // stored CustomContent body, or every future direct fetch would parse them
    // back out and trap the (now-repaired) macro in the recovery UI forever
    // (READ-ONLY banner + disabled Edit). Strip unconditionally before any
    // create or update. Defect 1: catches legacy-content-property migrations
    // where source=ContentProperty docs flow through the create branch.
    // Defect 2b: catches the orphan-recovery branch below as well.
    const bodyWithoutUiFlags = this.sanitizeCustomContentBody(value);

    // ZEN-1170 Defect 2b: when the diagram was loaded via orphan-sibling
    // recovery, the macro XML still references the dead orphan id, so no
    // macro on the page references this CC yet (count === 0). We still
    // want to update this CC in-place (rather than creating a third
    // record), AND preserve body.id = orphanId so future probe-based
    // recovery still finds this CC even if the macro-config repair via
    // view.submit doesn't land. recoveredFromOrphanId itself is also
    // stripped here so future direct fetches don't re-derive the flag.
    const recoveredFromOrphanId = value.recoveredFromOrphanId;
    const existingContainerId = customContentContainerId(existing);
    const samePage = !pageId || String(pageId) === String(existingContainerId);
    // ZEN-#169: `count` comes from AtlasPage.countMacros, which reads the
    // PUBLISHED atlas_doc_format (the Forge iframe can't see the editor's
    // draft). A macro whose customContentId binding lives only in an
    // unpublished draft therefore yields count===0 even though the cc loaded
    // cleanly and lives on this page — that is a draft-only binding (or an
    // orphan), NOT a copy. Forking there mints an orphan and, in the
    // non-submittable in-viewer Edit modal, throws on the config writeback.
    // Treat count<=1 as "safe to update in place" (0 = draft-only/orphan,
    // 1 = the normal single macro). Genuine copies still fork: same-page
    // duplicates via count>1 (the else branch) and cross-page via
    // samePage===false — both are also flagged earlier as isCopy in
    // saveToPlatform.
    const countAllowsUpdate = count <= 1;
    let saveValue: Diagram = bodyWithoutUiFlags as Diagram;
    if (recoveredFromOrphanId) {
      const { recoveredFromOrphanId: _id, ...bodyOnly } = bodyWithoutUiFlags as any;
      saveValue = { ...bodyOnly, id: recoveredFromOrphanId } as Diagram;
    }

    if (existing && samePage && countAllowsUpdate) {
      try {
        result = await this.updateCustomContentV2(existing, saveValue);
      } catch (error: any) {
        // updateCustomContentV2 already emitted update_custom_content_error;
        // don't re-track here (the redundant second emit doubled the error
        // counts on the dashboard). When the in-place update failed because the
        // backing record vanished (404 NOT_FOUND) between the existence check
        // and the PUT — a TOCTOU race, or content trashed/purged mid-edit —
        // recreate it on the current page so the user's edit is not lost rather
        // than dead-ending the save. A 404 means the id is gone, so recreating
        // cannot mint a duplicate of it.
        if (Number(error?.status) === 404) {
          trackEvent('update_recreate_fallback', 'update_recreate_fallback', 'info', {
            content_id: String(existing.id),
          });
          result = await this.createCustomContentV2(saveValue);
          return result;
        }
        throw error;
      }
    } else {
      if (count > 1) {
        console.warn(`Detected copied macro on the same page ${pageId}.`);
      }
      if (String(pageId) !== String(existingContainerId)) {
        console.warn(`Detected copied macro on page ${pageId} (current) and ${existingContainerId}.`);
      }
      result = await this.createCustomContentV2(saveValue);
    }
    return result;
  }

  getDialogCustomData() {
    return Promise.resolve(undefined);
  }

  isDisplayMode() {
    const ext = forgeGlobal.forgeContext?.extension;
    const modal = ext?.modal;
    // Bridge-opened modal: its explicit macroMode wins (modals inherit the
    // parent extension, so macro flags below may be stale copies).
    // fullscreen is a viewer context, not an editor — still display mode.
    if (modal) return modal.macroMode === 'fullscreen';
    // conf-app#368: the native macro-config surface (Confluence's own insert /
    // edit-params dialog) has no extension.modal — only
    // extension.macro.isConfiguring / isInserting. It is an authoring surface,
    // not display: classifying it as display stamped authoring preview renders
    // as surface:'viewer' (with no custom_content_id for new macros) and let
    // view-time attachment writes fire mid-authoring.
    return !ext?.macro?.isConfiguring && !ext?.macro?.isInserting;
  }

  async getAttachmentsV2(pageId?: string, queryParameters?: any, options?: ForgeRequestOptions): Promise<Array<Attachment>> {
    const hostId = await this._getCurrentPageId();
    pageId = pageId || hostId;
    queryParameters = queryParameters || {};
    const param = Object.keys(queryParameters).reduce((acc, i) => `${acc}${acc ? '&' : ''}${i}=${queryParameters[i]}`, '');
    // A blog post's attachments are under /blogposts/; /pages/{blogId} answers
    // 404, so the backup-PNG existence check never saw the PNG and every view
    // re-POSTed it into a "same file name" 400 (zenuml prod, 2026-12-04).
    const collection = this._isBlogPostHost() && String(pageId) === String(hostId) ? 'blogposts' : 'pages';
    const url = `/api/v2/${collection}/${pageId}/attachments${param ? `?${param}` : ''}`;
    const response = await forgeRequest(`/wiki${url}`, 'GET', undefined, options);
    const base = await this._getBaseUrl();
    return response?.results && response?.results.map((a: any) => Object.assign(a, {
      _links: {
        base,
        download: a.downloadLink
      }
    })) || [];
  }

  async _getCurrentUser(): Promise<IUser> {
    return {atlassianAccountId: forgeGlobal.forgeContext?.accountId};
  }

  async getCurrentSpace(): Promise<ISpace> {
    return this.currentSpace || (this.currentSpace = resolveForgeSpace() || {key: await this._page.getSpaceKey()});
  }

  async getCurrentSpaceAdmins(): Promise<SpaceAdmin[]> {
    return this.spaceAdminResolver.getSpaceAdmins(await this.getCurrentSpace());
  }

  async _getCurrentPageId(): Promise<string> {
    return this.currentPageId || (this.currentPageId = forgeGlobal.forgeContext?.extension?.content?.id || await this._page.getPageId());
  }

  /** True when the macro's host content is a blog post rather than a page. */
  _isBlogPostHost(): boolean {
    return forgeGlobal.forgeContext?.extension?.content?.type === 'blogpost';
  }

  async _getCurrentPageUrl(): Promise<string> {
    return this.currentPageUrl || (this.currentPageUrl = forgeGlobal.forgeContext?.extension?.location || await this._page.getHref());
  }

  async _getBaseUrl(): Promise<string> {
    const baseOf = (url: string) => {
      const u = new URL(url);
      const parts = u.pathname.split('/');
      const firstPart = parts.length > 0 && parts[1];
      return `${u.origin}/${firstPart}`;
    };
    return this.baseUrl || (this.baseUrl = baseOf(await this._getCurrentPageUrl()));
  }

  async _getLocationTarget(): Promise<LocationTarget> {
    return this.locationTarget || (this.locationTarget = await this._page.getLocationTarget());
  }

  isLite(): boolean {
    return forgeGlobal.isLite;
  }

  /**
   * Issue a Confluence REST request through Forge.
   * @param url The API endpoint URL (without /wiki prefix)
   * @param type HTTP method (GET, POST, PUT, etc.)
   * @param data Request body data (optional)
   */
  async request(url: string, type: string = 'GET', data: any = undefined): Promise<any> {
    // #1604: every write of diagram content (create, update, background sync,
    // delete) passes here. Ask about the page the write names first; a "no"
    // throws NoPageEditPermissionError and nothing is sent.
    if (isCustomContentWrite(url, type)) {
      await assertCanEditPageForWrite(customContentWritePageId(data), forgeGlobal.forgeContext?.accountId);
    }
    return await forgeRequest(`/wiki${url}`, type, data);
  }

  async requestAllPaginatedData(initialUrl: string, consumer: (data: any) => void): Promise<any> {
    return loadAllPaginatedData(this.request.bind(this), initialUrl, consumer);
  };

  async requestPaginatedDataUntil(initialUrl: string, consumer: (data: any) => void, shouldStop: () => boolean): Promise<void> {
    return loadPaginatedDataUntil(this.request.bind(this), initialUrl, consumer, shouldStop);
  };

  // _links (base/webui) is part of the standard v2 "get page by id" envelope
  // regardless of body-format — confirmed live against lite-dev on 2026-07-30
  // (identical _links shape with and without ?body-format=export_view) — so
  // callers can derive the page URL from this single response instead of a
  // second /pages/{id} round trip.
  async getCurrentPage(): Promise<{title: string, body: {export_view: {value: string}}, _links?: {base?: string, webui?: string}} | undefined> {
    const pageId = await this._getCurrentPageId();
    return await this.request(`/api/v2/pages/${pageId}?body-format=export_view`);
  }

  /**
   * Gets all versions of a custom content item and prints them to the console
   * @param contentId The ID of the custom content item
   * @returns Array of version objects
   */
  async getAndPrintContentVersions(contentId: string): Promise<any[]> {
    try {
      // Using the V2 API as specified in the documentation
      // https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-custom-content/#api-custom-content-id-get
      const url = `/api/v2/custom-content/${contentId}/versions?body-format=raw&limit=100`;
      const data = await this.request(url);
      const versions = data.results || [];

      console.log(`%cFound ${versions.length} versions for content ID: ${contentId}`, 'color: #4B5563; font-size: 14px; font-weight: bold;');

      // Create an array to store version data for table display
      const tableData = [];

      // Create a textarea for copying
      const textarea = document.createElement('textarea');
      textarea.style.position = 'fixed';
      textarea.style.top = '10px';
      textarea.style.right = '10px';
      textarea.style.width = '1px';
      textarea.style.height = '1px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);

      // Print each version details
      for (let i = 0; i < versions.length; i++) {
        const version = versions[i];

        // Style for version header
        console.log(`%c╔══ Version ${version.number} ══╗`, 'color: #1E40AF; background-color: #DBEAFE; font-size: 14px; font-weight: bold; padding: 5px; border-radius: 3px;');
        console.log(`%c║ Created: ${new Date(version.createdAt).toLocaleString()}`, 'color: #4B5563; padding-left: 10px;');

        // Fetch the specific version content
        try {
          const versionContentUrl = `/api/v2/custom-content/${contentId}?version=${version.number}&body-format=raw`;
          const versionData = await this.request(versionContentUrl);
          if (versionData.body?.raw?.value) {
            const diagramData = JSON.parse(versionData.body.raw.value);

            // Extract code based on diagram type
            const code = diagramData.diagramType === DiagramType.Mermaid ?
              (diagramData.mermaidCode || '') :
              (diagramData.code || '');

            // Add data to table array
            tableData.push({
              version: version.number,
              created: new Date(version.createdAt).toLocaleString(),
              title: diagramData.title || 'Untitled',
              codeLength: code ? code.length : 0
            });

            console.log(`%c║ Title: ${diagramData.title || 'Untitled'}`, 'color: #1F2937; padding-left: 10px; font-weight: bold;');

            // Style code differently based on diagram type
            if(diagramData.diagramType === DiagramType.Mermaid) {
              console.log(`%c║ Code (select and copy): `, 'color: #4B5563; padding-left: 10px;');
              console.log(`${code || 'Empty'}`);

              // Create a copy button
            } else {
              console.log(`%c║ Code (select and copy): `, 'color: #4B5563; padding-left: 10px;');
              console.log(`${code || 'Empty'}`);

              // Create a copy button
            }
          }
        } catch (e) {
          console.log(`%c║ Could not fetch or parse version content`, 'color: #B91C1C; padding-left: 10px;');
          console.error(e);
        }
        console.log(`%c╚════════════════╝`, 'color: #1E40AF; background-color: #DBEAFE; font-size: 14px; font-weight: bold; padding: 5px; border-radius: 3px;');
      }

      // Display a formatted table of all versions
      if (tableData.length > 0) {
        console.log('%cVersion Summary Table:', 'color: #1E40AF; font-size: 16px; font-weight: bold;');
        console.table(tableData, ['version', 'created', 'title', 'type', 'codeLength']);
      }

      // Clean up
      document.body.removeChild(textarea);

      return versions;
    } catch (e) {
      console.error('Error getting content versions:', e);
      trackEvent(JSON.stringify(e), 'get_content_versions', 'error');
      return [];
    }
  }
}
