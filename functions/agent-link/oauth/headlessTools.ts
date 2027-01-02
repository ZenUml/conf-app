// The headless tool surface: what an agent can do with the page closed.
//
// Every tool goes through the 3LO grant, so each call refreshes it if it has
// to and acts strictly as the user who consented. Nothing takes a cloudId on
// trust: a site must be one that `accessible-resources` returned for this
// user's grant, or the call is refused before any Confluence request goes out.
//
// THE WRITE TOOLS carry three properties from the paths that already exist,
// because each was paid for once already:
//
//   - `update_diagram` runs `guardUpdateDiagram` (parse + data-loss) against
//     the diagram's CURRENT stored DSL before writing. The relay path runs the
//     same guard; a headless write that skipped it would be the one way to
//     truncate a diagram that the product otherwise prevents.
//   - `create_diagram` treats `already_present` as success and `conflict` as a
//     refusal, exactly as addToPage.ts does (design §7). An agent that retries
//     must not duplicate a diagram, and an agent racing a human editor must
//     lose.
//   - `create_diagram` classifies the space against the Lite limit first
//     (§9.1, headlessGate.ts) for analytics. It never refuses, matching the
//     UI, whose paywall block was retired in 2026-09.

import { listAccessibleSites, type AtlassianAppConfig, type FetchLike, type AccessibleSite } from './atlassianClient';
import { confluenceReaderFor } from './confluenceReader';
import { confluenceRequestFor, type ConfluenceRequest } from './confluenceWriter';
import { checkCreateAllowed, type GateEnv } from './headlessGate';
import { buildMacroNode, countExtensions, embeddedContentIds, referencesCustomContent } from '../macroNode';
import { checkDataLoss, dataLossMessage, guardUpdateDiagram, type GuardSize } from '../updateDiagramGuard';
import { MERMAID_VERSION } from '../mermaidParseErrors';
import { expireAccessToken, getAccessToken, type GrantEventSink, type GrantStore } from './tokenStore';
import {
  customContentTypesFor,
  detectInstalledVariants,
  extensionKeyFor,
  NEWEST_FIRST,
  resolveMacroIdentity,
  VARIANTS,
  type ConfluenceGet,
  type IdentityFailureReason,
} from '../macroIdentity';

/**
 * Turn an identity refusal into something true.
 *
 * Every reason used to collapse into "Could not work out which ZenUML app that
 * site runs", which is only accurate for one of them. On 2026-10-03 a
 * 'no_extension_node' refusal was read as "ZenUML isn't installed" and sent a
 * user to Confluence admin to check an install that was fine — the resolver had
 * in fact FOUND our custom content and merely had no macro node to learn the
 * appId/environmentId from. The detail the resolver carries is appended, since
 * it names which of the causes it was.
 */
export function identityFailureMessage(
  reason: IdentityFailureReason,
  detail: string | undefined,
  suffix = '',
): string {
  const head =
    reason === 'no_macro_on_site'
      ? 'No ZenUML diagrams were found on that site.'
      : reason === 'no_extension_node'
        ? 'ZenUML is installed on that site, but none of the recent diagrams sampled sits on a page with a current ' +
          '(Forge) ZenUML macro, and older Connect-era macros do not record the app environment a new macro needs. ' +
          'This is not an installation problem: insert one diagram with ZenUML in Confluence, then retry.'
        : reason === 'app_id_mismatch'
          ? 'That site returned two conflicting ZenUML app identities, so it is not safe to write to it.'
          : 'Could not reach Confluence to work out which ZenUML app that site runs. This is usually temporary.';
  return `${head}${suffix}${detail ? ` (${detail})` : ''}`;
}

export interface HeadlessContext {
  store: GrantStore;
  secret: string;
  app: AtlassianAppConfig;
  fetchImpl: FetchLike;
  /** The Atlassian account id the MCP token is bound to. Never from the request. */
  userId: string;
  nowMs?: () => number;
  /** The KV bindings the paywall gate reads (design 9.1). Only create_diagram needs them. */
  gateEnv?: GateEnv;
  /** Told when the user's Atlassian grant fails to refresh or is dropped (analytics). */
  onGrantEvent?: GrantEventSink;
  /** Told which sites the grant reaches, so analytics can name the site without a second lookup. */
  onSitesListed?: (sites: readonly AccessibleSite[]) => void;
}

/**
 * MCP tool annotations. Both connector directories (Claude's and ChatGPT's)
 * reject a tool that lacks a `title` and the hint that applies to it, and
 * Claude derives auto-permissions from them: read-only tools run without a
 * prompt, destructive ones always ask. So every tool that writes to
 * Confluence is destructive here, including the two that only add — Claude's
 * review criteria ask for `destructiveHint: true` on any tool that modifies
 * data, and a page created or a macro appended is a publish others can see.
 */
export interface HeadlessToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  /** True when a call reaches beyond this server into the user's Confluence. */
  openWorldHint: boolean;
}

export interface HeadlessToolDescriptor {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: HeadlessToolAnnotations;
}

function readOnly(title: string): Pick<HeadlessToolDescriptor, 'title' | 'annotations'> {
  return {
    title,
    annotations: { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  };
}

function write(title: string, idempotentHint: boolean): Pick<HeadlessToolDescriptor, 'title' | 'annotations'> {
  return {
    title,
    annotations: { title, readOnlyHint: false, destructiveHint: true, idempotentHint, openWorldHint: true },
  };
}

const CONFIRM_LARGE_REMOVAL_DESCRIPTION =
  'Optional. Set to true only when the user asked to remove a large part of the content. Without it, a replacement that drops more than 20% is refused as a likely truncation.';

/**
 * How an accepted update compares with what it replaced, keyed by the result
 * object the tool returns. headlessMcp.ts reads it for analytics; it stays off
 * the result itself, so the agent never sees it.
 */
const writeSizes = new WeakMap<object, GuardSize>();

export function writeSizeOf(value: unknown): GuardSize | undefined {
  return typeof value === 'object' && value !== null ? writeSizes.get(value) : undefined;
}

function withWriteSize<T extends object>(value: T, size: GuardSize | undefined): T {
  if (size) writeSizes.set(value, size);
  return value;
}

export const HEADLESS_TOOLS: readonly HeadlessToolDescriptor[] = [
  {
    name: 'list_sites',
    ...readOnly('List Confluence sites'),
    description:
      'List the Confluence sites your ZenUML authorization can reach, each with the cloudId that identifies it. Read-only.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_diagrams',
    ...readOnly('List diagrams'),
    description:
      'List ZenUML diagrams on a site, most-recently-modified first, each with its contentId, title, page and diagramType (sequence, mermaid, plantuml, markdown, graph, OpenAPI, AsyncAPI; null when the stored record names none). Scope to one page with pageId, or omit it for the whole site. With pageId the list also includes diagrams embedded on that page from other pages, marked embedded: true with the page they are stored on. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        cloudId: { type: 'string', description: 'The Confluence site\'s cloudId.' },
        pageId: { type: 'string', description: 'Optional. Only diagrams on this page.' },
        limit: { type: 'number', description: 'Optional. Max rows (default 25, capped at 100).' },
      },
      required: ['cloudId'],
    },
  },
  {
    name: 'read_diagram',
    ...readOnly('Read diagram'),
    description:
      'Read one diagram of any type by its contentId: its title, diagramType, version, and complete source (ZenUML, Mermaid or PlantUML DSL, Markdown, draw.io XML, or an OpenAPI or AsyncAPI spec), and show it to the user. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        cloudId: { type: 'string', description: 'The Confluence site\'s cloudId.' },
        contentId: { type: 'string', description: 'The diagram\'s contentId.' },
      },
      required: ['cloudId', 'contentId'],
    },
  },
  {
    name: 'read_page',
    ...readOnly('Read page'),
    description:
      'Read a Confluence page: its title, version, space, and body in Confluence storage format. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        cloudId: { type: 'string', description: 'The Confluence site\'s cloudId.' },
        pageId: { type: 'string', description: 'The Confluence page id.' },
      },
      required: ['cloudId', 'pageId'],
    },
  },
  {
    name: 'create_page',
    ...write('Create page', false),
    description:
      'Create a Confluence page as a child of an existing one. The parent decides the space, so no space key is needed. Body is Confluence storage format (XHTML), documented at https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html: paragraphs are <p>…</p>, headings <h2>…</h2>, lists <ul><li>…</li></ul>.',
    inputSchema: {
      type: 'object',
      properties: {
        cloudId: { type: 'string', description: 'The Confluence site\'s cloudId.' },
        parentPageId: { type: 'string', description: 'The page to create this one under; it also fixes the space.' },
        title: { type: 'string', description: 'Must be unique within the space, as Confluence requires.' },
        body: { type: 'string', description: 'Confluence storage format (XHTML).' },
        draft: { type: 'boolean', description: 'Optional. True creates it unpublished, for a human to review and publish.' },
      },
      required: ['cloudId', 'parentPageId', 'title', 'body'],
    },
  },
  {
    name: 'update_page',
    ...write('Update page', true),
    description:
      'Replace a page’s body, and optionally its title. Send the COMPLETE new body in Confluence storage format (https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html) — this is not a patch. Refuses a body that looks like accidental truncation, and refuses to overwrite a page someone edited after you read it. Publishes one version, so page history can revert it.',
    inputSchema: {
      type: 'object',
      properties: {
        cloudId: { type: 'string', description: 'The Confluence site\'s cloudId.' },
        pageId: { type: 'string', description: 'The Confluence page id.' },
        body: { type: 'string', description: 'The complete new body, in Confluence storage format.' },
        title: { type: 'string', description: 'Optional. Leave out to keep the current title.' },
        version: {
          type: 'number',
          description:
            'The version you read. Supply it and the update is refused if the page moved on; omit it and the current version is used.',
        },
        summary: { type: 'string', description: 'Optional. Note for the version history.' },
        confirmLargeRemoval: {
          type: 'boolean',
          description: CONFIRM_LARGE_REMOVAL_DESCRIPTION,
        },
      },
      required: ['cloudId', 'pageId', 'body'],
    },
  },
  {
    name: 'get_status',
    ...readOnly('Get connection status'),
    description:
      'Which mode this connection is in, who it acts as, and which ZenUML app each reachable site runs. Read-only.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'update_diagram',
    ...write('Update diagram', true),
    description:
      `Replace a diagram’s source with new DSL, and optionally rename it with \`title\`. Reads the current source first and refuses a change that fails to parse or looks like accidental truncation. Mermaid is checked with Mermaid ${MERMAID_VERSION}, the version the diagram renders with; a parse refusal names the line and, for common mistakes, the fix. Saves a new version of the diagram, not of the page, so it does not appear in page history. To undo it, update it again with the source it had before the change. To rename only, send the unchanged source with the new \`title\`. Shows the updated diagram to the user.`,
    inputSchema: {
      type: 'object',
      properties: {
        cloudId: { type: 'string', description: 'The Confluence site\'s cloudId.' },
        contentId: { type: 'string', description: 'The diagram\'s contentId.' },
        dsl: { type: 'string', description: 'The complete new source. Not a patch.' },
        summary: { type: 'string', description: 'Optional. Note for the version history.' },
        title: {
          type: 'string',
          description: 'Optional. Renames the diagram to this title. Omit or leave blank to keep the current title.',
        },
        confirmLargeRemoval: {
          type: 'boolean',
          description: CONFIRM_LARGE_REMOVAL_DESCRIPTION,
        },
      },
      required: ['cloudId', 'contentId', 'dsl'],
    },
  },
  {
    name: 'create_diagram',
    ...write('Create diagram on page', false),
    description:
      'Create a diagram and place it on a page: stores the source, then appends the macro and publishes one page version, and shows the diagram to the user. Returns already_present if the page already carries it, and conflict if someone edited the page first (never overwrites).',
    inputSchema: {
      type: 'object',
      properties: {
        cloudId: { type: 'string', description: 'The Confluence site\'s cloudId.' },
        pageId: { type: 'string', description: 'The Confluence page to place it on.' },
        type: {
          type: 'string',
          description:
            'What the source is written in: sequence (ZenUML), mermaid, plantuml, markdown, graph (draw.io XML), openapi or asyncapi. Case-insensitive; anything else is refused, as is a type the site\'s ZenUML app has no macro for.',
        },
        dsl: { type: 'string', description: 'The diagram source.' },
        title: { type: 'string', description: 'Optional. Defaults to "Untitled diagram".' },
      },
      required: ['cloudId', 'pageId', 'type', 'dsl'],
    },
  },
];

/** AgentLinkFailureStep in the frontend catalog. */
export type HeadlessFailureStep =
  | 'list_sites'
  | 'identity'
  | 'variant_probe'
  | 'page_read'
  | 'page_publish'
  | 'page_create'
  | 'list'
  | 'diagram_read'
  | 'diagram_write'
  | 'content_create';

export class HeadlessToolError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'no_grant'
      | 'unknown_site'
      | 'not_found'
      | 'upstream'
      | 'bad_params'
      | 'forbidden'
      | 'conflict'
      | 'guardrail_rejected',
    readonly detail?: unknown,
    /**
     * Where an 'upstream' failure happened (AgentLinkFailureStep). Analytics
     * only: never sent to the client.
     */
    readonly step?: HeadlessFailureStep,
  ) {
    super(message);
    this.name = 'HeadlessToolError';
  }
}

async function sitesFor(ctx: HeadlessContext) {
  const now = (ctx.nowMs ?? Date.now)();
  const token = await getAccessToken(ctx.store, ctx.secret, ctx.app, ctx.fetchImpl, ctx.userId, now, ctx.onGrantEvent);
  if (!token.ok) {
    // 'reauthorize_required' and 'no_grant' (no grant stored, including one
    // dropped after Atlassian refused its refresh) are the user's to fix and
    // say so; only 'refresh_failed' is transient and must not be reported as
    // "you are logged out". 'no_grant' used to say "try again shortly", and an
    // agent retried nine times in 20 minutes (2026-11-23).
    throw new HeadlessToolError(
      token.reason !== 'refresh_failed'
        ? 'Your Atlassian authorization has ended, and retrying will fail until the user authorizes ZenUML again. Ask them to reconnect the ZenUML MCP server in their client (in Claude Code, from /mcp).'
        : 'Could not reach Atlassian to refresh your authorization. Try again shortly.',
      'no_grant',
      token.reason,
    );
  }
  const sites = await listAccessibleSites(ctx.fetchImpl, token.accessToken);
  if (!sites.ok) {
    // A 401 here is Atlassian rejecting the access token we just handed it, which
    // only a fresh authorization fixes. Reported as 'upstream' it read as a
    // Confluence blip, and every tool failed until the user re-authorized on
    // their own (2026-10-23). 'no_grant' answers with the OAuth challenge.
    if (sites.status === 401) {
      // Without this the same refused token is reused until its expiry, while
      // the grant still looks live to the token endpoint and every client
      // refresh succeeds.
      await expireAccessToken(ctx.store, ctx.userId).catch(() => undefined);
      throw new HeadlessToolError(
        'Atlassian no longer accepts this authorization, and retrying will fail until the user authorizes ZenUML again. Ask them to reconnect the ZenUML MCP server in their client (in Claude Code, from /mcp).',
        'no_grant',
        'sites_unauthorized',
      );
    }
    throw new HeadlessToolError('Could not list your Atlassian sites.', 'upstream', { status: sites.status, detail: sites.detail }, 'list_sites');
  }
  ctx.onSitesListed?.(sites.sites);
  return sites.sites;
}

/** Sites named in an unknown_site refusal; list_sites has the rest. */
const MAX_SITES_IN_REFUSAL = 10;

/**
 * The refusal for a cloudId the grant does not reach, naming the ones it does.
 * In 2026-11 agents resent the same cloudId two or three times before calling
 * list_sites, or sent a site URL or name where the cloudId goes; the sites are
 * already in hand here, so the retry needs no extra call.
 */
export function unknownSite(cloudId: string, sites: Array<{ cloudId: string; name: string; url: string }>) {
  if (sites.length === 0) {
    return new HeadlessToolError(
      `cloudId ${JSON.stringify(cloudId)} is not a site your authorization can reach, and it reaches no Confluence site at all. ` +
        'Ask the user to authorize ZenUML again and grant access to the site that has the diagram.',
      'unknown_site',
    );
  }
  const listed = sites
    .slice(0, MAX_SITES_IN_REFUSAL)
    .map((s) => `${s.name} (${s.url}): cloudId ${s.cloudId}`)
    .join('; ');
  const more = sites.length > MAX_SITES_IN_REFUSAL ? `; and ${sites.length - MAX_SITES_IN_REFUSAL} more (call list_sites)` : '';
  return new HeadlessToolError(
    `cloudId ${JSON.stringify(cloudId)} is not a site your authorization can reach. ` +
      `Pass the cloudId, not the site URL or name. Sites it can reach: ${listed}${more}. ` +
      'If the diagram is on a site not listed, ask the user to authorize ZenUML again and grant access to that site.',
    'unknown_site',
  );
}

/**
 * A reader for `cloudId`, but only after checking the user can actually reach
 * that site. Skipping this would let any cloudId a caller invented be proxied
 * with the user's token — the token would refuse it, but only after we had
 * made the request on their behalf.
 */
async function readerFor(ctx: HeadlessContext, cloudId: string): Promise<ConfluenceGet> {
  const sites = await sitesFor(ctx);
  if (!sites.some((s) => s.cloudId === cloudId)) throw unknownSite(cloudId, sites);
  return confluenceReaderFor({
    store: ctx.store,
    secret: ctx.secret,
    app: ctx.app,
    fetchImpl: ctx.fetchImpl,
    userId: ctx.userId,
    cloudId,
    onGrantEvent: ctx.onGrantEvent,
  });
}

interface CustomContentRow {
  id?: unknown;
  title?: unknown;
  type?: unknown;
  version?: { createdAt?: unknown; number?: unknown };
  pageId?: unknown;
  spaceId?: unknown;
  body?: { raw?: { value?: unknown } };
}

/** The site row for `cloudId`, or a refusal. Every write path starts here. */
async function assertReachable(ctx: HeadlessContext, cloudId: string) {
  const sites = await sitesFor(ctx);
  const site = sites.find((s) => s.cloudId === cloudId);
  if (!site) throw unknownSite(cloudId, sites);
  return site;
}

function requestFor(ctx: HeadlessContext, cloudId: string): ConfluenceRequest {
  return confluenceRequestFor({
    store: ctx.store,
    secret: ctx.secret,
    app: ctx.app,
    fetchImpl: ctx.fetchImpl,
    userId: ctx.userId,
    cloudId,
    nowMs: ctx.nowMs,
    onGrantEvent: ctx.onGrantEvent,
  });
}

/**
 * Every diagram write checks page edit permission (#1604), as in the app:
 * Confluence is asked what the caller may do on the page (or blog post) that
 * stores the diagram, and a definite "no update" refuses before anything is
 * written. A failed or unreadable answer writes as before, like the app's
 * "unknown".
 */
async function assertCanEditContainer(
  request: ConfluenceRequest,
  container: { pageId?: unknown; blogPostId?: unknown },
): Promise<void> {
  const id = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
  const pageId = id(container.pageId);
  const blogPostId = id(container.blogPostId);
  const path = pageId
    ? `/wiki/api/v2/pages/${encodeURIComponent(pageId)}/operations`
    : blogPostId
      ? `/wiki/api/v2/blogposts/${encodeURIComponent(blogPostId)}/operations`
      : '';
  if (!path) return;
  let operations: unknown;
  try {
    const res = await request(path);
    if (!res.ok) return;
    operations = (res.body as { operations?: unknown })?.operations;
  } catch {
    return;
  }
  if (!Array.isArray(operations)) return;
  if (!operations.some((o) => (o as { operation?: unknown })?.operation === 'update')) {
    throw new HeadlessToolError('You do not have permission to edit the page that holds that diagram.', 'forbidden');
  }
}

/**
 * Which field of the stored body holds the source for `diagramType`.
 *
 * Mirrors getDiagramData in src/model/Diagram/DiagramTypeConfig.ts — the one
 * the viewer renders from — duplicated for the same Worker reason as
 * DIAGRAM_TYPE_BY_FOLDED below. Only sequence and the API specs live in
 * `code`. The first headless version wrote every type there, so a mermaid
 * diagram it created rendered as the empty "Start with Mermaid" state while
 * read_diagram, which read `code` too, showed the source as if all was well
 * (zenuml.atlassian.net, 2026-10-10).
 */
export function sourceFieldFor(diagramType: string | undefined, raw: Record<string, unknown> = {}): string {
  switch (diagramType) {
    case 'mermaid':
      return 'mermaidCode';
    case 'markdown':
      return 'markdownCode';
    case 'plantuml':
      return 'plantUmlCode';
    case 'graph':
      // A Board macro publishes boardGraphXml; legacy Board records without
      // that field still publish graphXml.
      return raw.graphEditorMode === 'board' && raw.boardGraphXml !== undefined ? 'boardGraphXml' : 'graphXml';
    default:
      return 'code';
  }
}

/**
 * The stored diagram body: JSON in a `raw` body carrying `title`,
 * `diagramType`, and the source under the field sourceFieldFor names.
 *
 * Tolerant on purpose. Older records and other variants have carried extra
 * fields, and an update must preserve whatever it did not set rather than
 * rewrite the record to this module's idea of the shape.
 */
function parseStoredDiagram(value: unknown): {
  raw: Record<string, unknown>;
  code?: string;
  diagramType?: string;
  field: string;
} {
  if (typeof value !== 'string') return { raw: {}, field: 'code' };
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    const diagramType = typeof parsed.diagramType === 'string' ? parsed.diagramType : undefined;
    const field = sourceFieldFor(diagramType, parsed);
    // A record the first headless version wrote has the source in `code` and
    // no type field at all. An app-written record has the type field (maybe
    // empty) and a stale sample in `code`, so fall back only when it is absent.
    const fromField = parsed[field];
    const fromCode = field !== 'code' && fromField === undefined ? parsed.code : undefined;
    const code = typeof fromField === 'string' ? fromField : typeof fromCode === 'string' ? fromCode : undefined;
    return { raw: parsed, code, diagramType, field };
  } catch {
    // Not JSON: treat the whole value as the source, which is what the
    // earliest records were.
    return { raw: {}, code: value, field: 'code' };
  }
}

/**
 * The version message. §9.3: an agent's edit must be identifiable in page
 * history, so the agent is always named even when the caller supplies a note.
 */
function summaryFor(summary: unknown, title?: string): string {
  const note = typeof summary === 'string' && summary.trim() ? ` — ${summary.trim().slice(0, 200)}` : '';
  return title ? `Added ZenUML diagram "${title}" via Agent Link${note}` : `Updated by ZenUML Agent Link${note}`;
}

/** The update_diagram version message; names the new title when the call renamed the diagram. */
function updateSummaryFor(summary: unknown, renamedTo?: string): string {
  const base = summaryFor(summary);
  if (!renamedTo) return base;
  const note = typeof summary === 'string' && summary.trim() ? ` — ${summary.trim().slice(0, 200)}` : '';
  return `${base.slice(0, base.length - note.length)}, renamed to "${renamedTo}"${note}`;
}

/**
 * The exact `diagramType` strings the app stores and compares against.
 *
 * Mirrors the DiagramType enum in src/model/Diagram/Diagram.ts, duplicated for
 * the same reason macroIdentity duplicates VARIANTS: this runs in a Worker,
 * where importing the frontend model is not possible. Note the enum is NOT
 * uniformly lowercase — 'OpenAPI' and 'AsyncAPI' are mixed case — and every
 * consumer compares with `===` (GenericViewer.vue's switches,
 * ApWrapper2.ts:454), so a value that differs only in case renders as
 * DiagramType.Unknown.
 *
 * This is why the caller's `type` is normalised rather than stored verbatim:
 * the first version wrote what the agent sent ('Sequence', 'Mermaid', as this
 * tool's own description asked for), which matched nothing and produced
 * macros that render as the wrong type.
 */
const DIAGRAM_TYPE_BY_FOLDED: Record<string, string> = {
  sequence: 'sequence',
  mermaid: 'mermaid',
  markdown: 'markdown',
  plantuml: 'plantuml',
  graph: 'graph',
  openapi: 'OpenAPI',
  asyncapi: 'AsyncAPI',
};

/** The canonical stored value for a caller-supplied type, or null if we do not know it. */
export function canonicalDiagramType(raw: string): string | null {
  return DIAGRAM_TYPE_BY_FOLDED[raw.trim().toLowerCase()] ?? null;
}

/**
 * Is this custom-content type one a ZenUML variant writes?
 *
 * Checked across ALL variants rather than the resolved one: a site can carry
 * content from an earlier variant (a lite→full conversion leaves both), and
 * refusing to edit a diagram we demonstrably wrote would be wrong. What this
 * excludes is the content every OTHER app on the site stores.
 */
function isZenUmlContentType(type: unknown): boolean {
  if (typeof type !== 'string') return false;
  return VARIANTS.some((profile) => customContentTypesFor(profile).includes(type));
}

/** The custom-content type this variant stores `diagramType` under. */
function customContentTypeFor(identity: { variant: string; appId: string }, diagramType: string): string {
  const profile = VARIANTS.find((v) => v.variant === identity.variant)!;
  const types = customContentTypesFor(profile);
  const folded = diagramType.toLowerCase();
  // lite/full split sequence-family and graph across two types; diagramly and
  // asyncapi store everything under one, so `find` falling through to the
  // first entry is correct there rather than a guess.
  const graph = types.find((t) => t.endsWith('-graph'));
  if (folded === 'graph' && graph) return graph;
  return types.find((t) => !t.endsWith('-graph')) ?? types[0];
}

/**
 * The space key for a page, read out of the page response we already have.
 *
 * NOT from `/wiki/api/v2/spaces/{id}`: that endpoint needs
 * `read:space:confluence`, which REQUIRED_SCOPES deliberately does not ask
 * for, so it answers 401 "scope does not match" every time (verified against
 * a real site 2026-09-26). The first version of this called it anyway and
 * swallowed the failure, which silently handed the paywall gate an empty
 * space key — and an empty key misses both the licence lookup and the macro
 * count, so §9.1's gate could never fire in production.
 *
 * `_links.webui` is `/spaces/<KEY>/pages/<id>/<slug>` and is covered by the
 * page read itself.
 */
export function spaceKeyFromLinks(links: unknown): string {
  const webui = (links as { webui?: unknown })?.webui;
  if (typeof webui !== 'string') return '';
  const match = /^\/spaces\/([^/]+)\//.exec(webui);
  return match ? decodeURIComponent(match[1]) : '';
}

/**
 * Does this 400 body say the version was the problem?
 *
 * Confluence reports a stale optimistic-lock version as 400 "Version must be
 * incremented" as well as 409 (ADR 0003's context records the 400 form from a
 * live probe). Every other 400 is a request we got wrong, and telling the
 * agent to re-read and retry would loop forever on it.
 */
function mentionsVersionConflict(body: unknown): boolean {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? '');
  return /version/i.test(text) && /(increment|conflict|current|match)/i.test(text);
}

interface PageRead {
  title: string;
  version: number;
  spaceId?: string;
  spaceKey: string;
  url: string;
  /** Storage-format body, or '' when the read did not ask for one. */
  body: string;
}

/**
 * One page, in the shape the page tools need.
 *
 * `bodyFormat: null` skips the body — worth it on the parent-page read in
 * create_page, which only needs the space and the fact that the caller can
 * see the page at all.
 */
async function readPage(
  request: ConfluenceRequest,
  pageId: string,
  opts: { bodyFormat?: 'storage' | null } = {},
): Promise<PageRead> {
  const format = opts.bodyFormat === undefined ? 'storage' : opts.bodyFormat;
  const query = format ? `?body-format=${format}` : '';
  const res = await request(`/wiki/api/v2/pages/${encodeURIComponent(pageId)}${query}`);
  if (res.status === 403) throw new HeadlessToolError('You do not have permission to read that page.', 'forbidden');
  if (res.status === 404) throw new HeadlessToolError('No page with that id.', 'not_found');
  if (!res.ok) throw new HeadlessToolError('Could not read the page.', 'upstream', { status: res.status }, 'page_read');

  const page = res.body as {
    title?: unknown;
    spaceId?: unknown;
    version?: { number?: unknown };
    body?: { storage?: { value?: unknown } };
    _links?: unknown;
  };
  const version = Number(page.version?.number);
  if (!Number.isFinite(version)) throw new HeadlessToolError('That page reports no version.', 'upstream', undefined, 'page_read');

  return {
    title: typeof page.title === 'string' ? page.title : '',
    version,
    spaceId: page.spaceId === undefined || page.spaceId === null ? undefined : String(page.spaceId),
    spaceKey: spaceKeyFromLinks(page._links),
    url: pageUrlFrom(page._links),
    body: typeof page.body?.storage?.value === 'string' ? page.body.storage.value : '',
  };
}

/** The page's own URL, assembled from the `_links` a v2 read returns. */
function pageUrlFrom(links: unknown): string {
  const l = (links ?? {}) as { base?: unknown; webui?: unknown };
  if (typeof l.base !== 'string' || typeof l.webui !== 'string') return '';
  return `${l.base}${l.webui}`;
}

/** Confluence's own words for a refusal, trimmed — never echoed into analytics. */
function errorText(body: unknown): string {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? '');
  return text.slice(0, 200);
}

/**
 * The truncation check for a page body.
 *
 * Deliberately the same test and the same message as the diagram guard's
 * data-loss check (updateDiagramGuard.ts), because it is the same accident: an
 * agent that meant to add a paragraph sending only that paragraph as the whole
 * body. There is no parser here — storage format is XHTML, and "does it
 * parse" is not the question — so this is the length test alone.
 */
function guardPageBody(
  current: string,
  next: string,
  confirmLargeRemoval: boolean,
): { ok: true; size: GuardSize } | { ok: false; message: string; kept_pct?: number } {
  const loss = checkDataLoss(current, next);
  if (loss.suspected && !confirmLargeRemoval) {
    return { ok: false, message: dataLossMessage('page', loss), kept_pct: loss.keptPct };
  }
  return {
    ok: true,
    size: {
      input_len: current.length,
      output_len: next.length,
      kept_pct: loss.keptPct,
      ...(loss.suspected ? { overridden: true as const } : {}),
    },
  };
}

/**
 * Is this the graph-only custom-content type? lite/full store graphs under
 * their own `-graph` type and every other diagram type under the other one
 * (customContentTypeFor here; DIAGRAM_TYPE_TO_CONTENT_KEY in ApWrapper2.ts).
 * The reverse does not hold: older graphs sit under the sequence type too.
 */
function isGraphContentType(type: unknown): boolean {
  return typeof type === 'string' && type.endsWith('-graph');
}

/**
 * What kind of diagram a listed row is. The custom-content type cannot say:
 * the sequence type holds mermaid, plantuml, OpenAPI and older graphs alike,
 * and listing it as `type` led an agent to call a Mermaid flowchart a sequence
 * diagram (zenuml-review, 2026-10-24). Graph-type rows are fetched without a
 * body, so their (possibly large) XML never travels.
 */
function listedDiagramType(row: CustomContentRow): string | null {
  if (isGraphContentType(row.type)) return 'graph';
  const stored = parseStoredDiagram(row.body?.raw?.value).diagramType;
  if (!stored) return null;
  return canonicalDiagramType(stored) ?? stored;
}

/** At most this many embed targets are fetched per listing: one request each. */
const MAX_EMBEDS_LISTED = 25;

/**
 * The diagrams a page shows through embed macros, as listing rows marked
 * `embedded: true`. Each row is the embedded diagram itself — its own
 * contentId, type and the page it is stored on — so read_diagram on it draws
 * it like any other. Targets already listed (stored on this page), of a type
 * that is not ours, or that this user cannot read are left out: the macro on
 * the page shows nothing more for them either.
 *
 * Null when the page body cannot be read; the caller says so.
 */
async function embeddedDiagramRows(
  get: ConfluenceGet,
  cloudId: string,
  pageId: string,
  types: string[],
  alreadyListed: Set<string>,
): Promise<Array<ReturnType<typeof diagramRow> & { embedded: true }> | null> {
  const res = await get(`/wiki/api/v2/pages/${encodeURIComponent(pageId)}?body-format=atlas_doc_format`);
  if (res.status !== 200) return null;
  let adf: unknown;
  try {
    adf = JSON.parse(String((res.body as { body?: { atlas_doc_format?: { value?: unknown } } })?.body?.atlas_doc_format?.value));
  } catch {
    return null;
  }

  const ids = embeddedContentIds(adf, cloudId).filter((id) => !alreadyListed.has(id)).slice(0, MAX_EMBEDS_LISTED);
  const rows = await Promise.all(
    ids.map(async (id) => {
      const target = await get(`/wiki/api/v2/custom-content/${encodeURIComponent(id)}?body-format=raw`);
      if (target.status !== 200) return null;
      const row = target.body as CustomContentRow;
      if (typeof row?.type !== 'string' || !types.includes(row.type)) return null;
      return { ...diagramRow(row), embedded: true as const };
    }),
  );
  return rows.filter((r): r is NonNullable<typeof r> => r !== null);
}

function diagramRow(row: CustomContentRow) {
  return {
    contentId: typeof row.id === 'string' ? row.id : String(row.id ?? ''),
    title: typeof row.title === 'string' ? row.title : '',
    diagramType: listedDiagramType(row),
    pageId: typeof row.pageId === 'string' ? row.pageId : undefined,
    modifiedAt: typeof row.version?.createdAt === 'string' ? row.version.createdAt : undefined,
  };
}

export async function callHeadlessTool(
  name: string,
  args: Record<string, unknown>,
  ctx: HeadlessContext,
): Promise<unknown> {
  switch (name) {
    case 'list_sites': {
      const sites = await sitesFor(ctx);
      return { sites: sites.map((s) => ({ cloudId: s.cloudId, name: s.name, url: s.url })) };
    }

    case 'get_status': {
      const sites = await sitesFor(ctx);
      // Resolving the identity is one probe per site; with several sites that
      // is several round trips, which is why it lives in get_status rather
      // than being done eagerly on every call.
      const rows = [];
      for (const site of sites) {
        const identity = await resolveMacroIdentity(await readerFor(ctx, site.cloudId));
        rows.push({
          cloudId: site.cloudId,
          url: site.url,
          variant: identity.ok ? identity.identity.variant : null,
          identity: identity.ok ? 'resolved' : identity.reason,
        });
      }
      return {
        mode: 'headless',
        // The account id, not a name or an email: it is what the grant is
        // keyed by, and it is the only identity we hold.
        actingAs: ctx.userId,
        // Derived from the tool list, not hardcoded: the first version said
        // ['read'] and stayed that way after the write tools shipped, telling
        // agents they could not do what they could.
        capabilities: HEADLESS_TOOLS.some((t) => t.name === 'update_diagram' || t.name === 'create_diagram')
          ? ['read', 'write']
          : ['read'],
        sites: rows,
      };
    }

    case 'list_diagrams': {
      const cloudId = typeof args.cloudId === 'string' ? args.cloudId : '';
      if (!cloudId) throw new HeadlessToolError('cloudId is required; call list_sites first.', 'bad_params');
      const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 100);
      const get = await readerFor(ctx, cloudId);

      // Listing needs only the variant, which the custom-content type alone
      // proves. It used to run the full identity resolve — a page sample
      // hunting for an environmentId only a create needs — and so refused to
      // list anything on zenuml.atlassian.net, whose sampled pages held only
      // Connect-era macros (2026-10-05). A site can also run several variants
      // at once; list them all.
      const installed = await detectInstalledVariants(get);
      if (installed.variants.length === 0) {
        throw installed.probeError
          ? new HeadlessToolError(
              identityFailureMessage('probe_failed', installed.probeError),
              'upstream',
              'probe_failed',
              'variant_probe',
            )
          : new HeadlessToolError(identityFailureMessage('no_macro_on_site', undefined), 'not_found', 'no_macro_on_site');
      }

      // Only OUR content types. A site's custom content is shared by every
      // app on it — an unfiltered listing on whimet4 came back full of
      // draw.io rows (2026-09-25) — and a caller asking for ZenUML diagrams
      // has no way to tell which of those are ours.
      const types = VARIANTS.filter((v) => installed.variants.includes(v.variant)).flatMap(customContentTypesFor);
      const pageId = typeof args.pageId === 'string' ? args.pageId : '';

      const rows: CustomContentRow[] = [];
      if (pageId) {
        // The page-scoped endpoint takes no type filter, so filter on the way out.
        // Bodies come along for the diagram type; one page's worth is small.
        const res = await get(`/wiki/api/v2/pages/${encodeURIComponent(pageId)}/custom-content?limit=250&body-format=raw`);
        if (res.status !== 200) {
          throw new HeadlessToolError('Confluence refused the listing.', 'upstream', { status: res.status }, 'list');
        }
        for (const row of (res.body as { results?: CustomContentRow[] })?.results ?? []) {
          if (typeof row.type === 'string' && types.includes(row.type)) rows.push(row);
        }
      } else {
        for (const type of types) {
          // Newest first at the source: the default is oldest first, and the
          // sort below only reorders what came back — so without this the tool
          // returned each type's OLDEST `limit` rows as "most recent".
          const body = isGraphContentType(type) ? '' : '&body-format=raw';
          const res = await get(`/wiki/api/v2/custom-content?type=${encodeURIComponent(type)}&limit=${limit}&${NEWEST_FIRST}${body}`);
          // A 404 is Confluence saying this variant never wrote that type —
          // information, not a failure (the same rule macroIdentity applies).
          if (res.status === 404) continue;
          if (res.status !== 200) {
            throw new HeadlessToolError('Confluence refused the listing.', 'upstream', { status: res.status }, 'list');
          }
          rows.push(...((res.body as { results?: CustomContentRow[] })?.results ?? []));
        }
      }

      const listed: Array<ReturnType<typeof diagramRow> & { embedded?: true }> = rows.map(diagramRow);
      let embedsUnread = false;
      if (pageId) {
        const embeds = await embeddedDiagramRows(get, cloudId, pageId, types, new Set(listed.map((d) => d.contentId)));
        if (embeds === null) embedsUnread = true;
        else listed.push(...embeds);
      }

      const diagrams = listed
        .sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''))
        .slice(0, limit);
      return {
        cloudId,
        variants: installed.variants,
        diagrams,
        // Said rather than silently missing: the listing above is still right,
        // but it may lack diagrams the page shows through an embed macro.
        ...(embedsUnread ? { note: 'Could not read the page body, so diagrams embedded on it from other pages are not listed.' } : {}),
      };
    }

    case 'read_diagram': {
      const cloudId = typeof args.cloudId === 'string' ? args.cloudId : '';
      const contentId = typeof args.contentId === 'string' ? args.contentId : '';
      if (!cloudId || !contentId) {
        throw new HeadlessToolError('cloudId and contentId are required.', 'bad_params');
      }
      const get = await readerFor(ctx, cloudId);
      const res = await get(`/wiki/api/v2/custom-content/${encodeURIComponent(contentId)}?body-format=raw`);
      if (res.status === 404) throw new HeadlessToolError('No diagram with that contentId.', 'not_found');
      if (res.status !== 200) {
        throw new HeadlessToolError('Confluence refused the read.', 'upstream', { status: res.status }, 'diagram_read');
      }
      const body = res.body as {
        id?: unknown;
        title?: unknown;
        type?: unknown;
        version?: { number?: unknown };
        body?: { raw?: { value?: unknown } };
      };
      const stored = parseStoredDiagram(body.body?.raw?.value);
      return {
        contentId,
        title: typeof body.title === 'string' ? body.title : '',
        type: typeof body.type === 'string' ? body.type : '',
        // The optimistic-lock value a future update_diagram will have to carry
        // (ADR 0003's context: a stale version is a 400, not a silent
        // overwrite). Surfaced now so a reader can see what it would send.
        version: typeof body.version?.number === 'number' ? body.version.number : undefined,
        // The DSL itself, unwrapped from the stored envelope, so what an agent reads is what update_diagram takes back.
        // Returning the raw envelope made the obvious "read, edit, write back"
        // loop fail the parse guard: the agent edited JSON, not DSL.
        diagramType: stored.diagramType,
        source: stored.code ?? '',
      };
    }

    case 'update_diagram': {
      const cloudId = typeof args.cloudId === 'string' ? args.cloudId : '';
      const contentId = typeof args.contentId === 'string' ? args.contentId : '';
      const dsl = typeof args.dsl === 'string' ? args.dsl : '';
      if (!cloudId || !contentId || !dsl) {
        throw new HeadlessToolError('cloudId, contentId and dsl are required.', 'bad_params');
      }
      await assertReachable(ctx, cloudId);
      const request = requestFor(ctx, cloudId);

      const read = await request(`/wiki/api/v2/custom-content/${encodeURIComponent(contentId)}?body-format=raw`);
      if (read.status === 404) throw new HeadlessToolError('No diagram with that contentId.', 'not_found');
      if (read.status === 403) throw new HeadlessToolError('You do not have permission to edit that diagram.', 'forbidden');
      if (!read.ok) throw new HeadlessToolError('Could not read the diagram.', 'upstream', { status: read.status }, 'diagram_read');

      const current = read.body as {
        id?: unknown;
        type?: unknown;
        status?: unknown;
        pageId?: unknown;
        blogPostId?: unknown;
        title?: unknown;
        version?: { number?: unknown };
        body?: { raw?: { value?: unknown } };
      };
      // Ours, or nothing. A site's custom content is shared by every app on
      // it, and without this check an agent handed (or guessing) a draw.io
      // contentId would have its XML body replaced with our JSON — the user's
      // drawing destroyed, under a version message naming Agent Link. The
      // caller's own permissions do not protect them here: they can edit that
      // content, they just never asked us to.
      if (!isZenUmlContentType(current.type)) {
        throw new HeadlessToolError(
          'That content is not a ZenUML diagram. Use list_diagrams for the ones this tool can edit.',
          'bad_params',
          { type: typeof current.type === 'string' ? current.type : undefined },
        );
      }

      await assertCanEditContainer(request, current);

      const stored = parseStoredDiagram(current.body?.raw?.value);

      // The guard, against the CURRENT stored DSL — the same check the relay
      // path runs. A headless write that skipped it would be the one way to
      // truncate a diagram that the product otherwise prevents.
      const verdict = await guardUpdateDiagram(
        dsl,
        { diagramType: stored.diagramType, dsl: stored.code },
        { confirmLargeRemoval: args.confirmLargeRemoval === true },
      );
      if (!verdict.ok) {
        throw new HeadlessToolError(verdict.message, 'guardrail_rejected', {
          reason: verdict.reason,
          errors: verdict.errors,
          input_len: verdict.input_len,
          output_len: verdict.output_len,
          kept_pct: verdict.kept_pct,
          hint: verdict.hint,
          diagramType: stored.diagramType,
        });
      }

      const versionNumber = Number(current.version?.number);
      // A rename sets the record title AND the body JSON title, as the viewer's
      // rename does (renameDiagramTitle -> updateCustomContentV2). Blank or
      // non-string = no rename, both stay as stored.
      const requestedTitle = typeof args.title === 'string' ? args.title.trim() : '';
      const currentTitle = typeof current.title === 'string' ? current.title : 'Untitled diagram';
      const nextBody: Record<string, unknown> = { ...stored.raw, [stored.field]: dsl };
      if (requestedTitle) nextBody.title = requestedTitle;
      const write = await request(`/wiki/api/v2/custom-content/${encodeURIComponent(contentId)}`, {
        method: 'PUT',
        body: {
          id: String(current.id ?? contentId),
          type: current.type,
          status: typeof current.status === 'string' ? current.status : 'current',
          pageId: current.pageId,
          title: requestedTitle || currentTitle,
          body: { value: JSON.stringify(nextBody), representation: 'raw' },
          version: {
            number: (Number.isFinite(versionNumber) ? versionNumber : 0) + 1,
            // §9.3: page history must show which edits an agent made.
            message: updateSummaryFor(args.summary, requestedTitle || undefined),
          },
        },
      });
      if (write.status === 403) throw new HeadlessToolError('You do not have permission to edit that diagram.', 'forbidden');
      // 409 is unambiguous. 400 is only a conflict when Confluence says the
      // version is the problem — it is also what a malformed body or a bad
      // field returns, and reporting those as "someone else changed this"
      // sends an agent into a re-read loop against an error re-reading cannot
      // fix.
      if (write.status === 409 || (write.status === 400 && mentionsVersionConflict(write.body))) {
        throw new HeadlessToolError('Someone else changed this diagram first. Read it again before updating.', 'conflict', {
          status: write.status,
        });
      }
      if (!write.ok) throw new HeadlessToolError('Confluence refused the update.', 'upstream', { status: write.status }, 'diagram_write');

      return withWriteSize({
        result: 'updated',
        contentId,
        version: (Number.isFinite(versionNumber) ? versionNumber : 0) + 1,
        diff: verdict.diff,
        unvalidated: verdict.unvalidated,
        titleChanged: !!requestedTitle && requestedTitle !== currentTitle,
        // What the MCP Apps view draws (extractDiagram in src/mcp-app-view.ts
        // matches `diagramType` + `dsl`). Without these the view under an
        // update showed "No diagram in this result." in claude.ai (2026-10-24).
        title: requestedTitle || currentTitle,
        diagramType: stored.diagramType,
        dsl,
      }, verdict.size);
    }

    case 'create_diagram': {
      const cloudId = typeof args.cloudId === 'string' ? args.cloudId : '';
      const pageId = typeof args.pageId === 'string' ? args.pageId : '';
      const diagramType = typeof args.type === 'string' ? args.type : '';
      const dsl = typeof args.dsl === 'string' ? args.dsl : '';
      if (!cloudId || !pageId || !diagramType || !dsl) {
        throw new HeadlessToolError('cloudId, pageId, type and dsl are required.', 'bad_params');
      }
      // Normalised before anything else: the stored value has to be one the
      // viewer recognises, and an unknown type is a refusal rather than a
      // macro that renders as Unknown on the user's page.
      const storedType = canonicalDiagramType(diagramType);
      if (!storedType) {
        throw new HeadlessToolError(
          `Unknown diagram type "${diagramType}". Use one of: sequence, mermaid, plantuml, markdown, graph, openapi, asyncapi.`,
          'bad_params',
        );
      }

      const site = await assertReachable(ctx, cloudId);
      const request = requestFor(ctx, cloudId);
      const get: ConfluenceGet = async (path) => {
        const res = await request(path);
        return { status: res.status, body: res.body };
      };

      const identity = await resolveMacroIdentity(get);
      if (!identity.ok) {
        throw new HeadlessToolError(
          identityFailureMessage(identity.reason, identity.detail, ' The macro key cannot be built without it.'),
          'upstream',
          identity.reason,
          'identity',
        );
      }
      // Refuse rather than guess: a malformed extensionKey renders as an
      // unknown extension on a customer's page (addToPage.ts, 2026-08-11).
      const extensionKey = extensionKeyFor(identity.identity, storedType);
      if (!extensionKey) {
        throw new HeadlessToolError(
          `That site's ZenUML app (${identity.identity.variant}) has no macro for diagram type "${storedType}".`,
          'bad_params',
        );
      }

      // Read the page BEFORE creating anything: a create followed by a
      // forbidden page write would leave orphaned content the user never
      // asked for and cannot see.
      const pageRead = await request(
        `/wiki/api/v2/pages/${encodeURIComponent(pageId)}?body-format=atlas_doc_format`,
      );
      if (pageRead.status === 403) throw new HeadlessToolError('You do not have permission to read that page.', 'forbidden');
      if (pageRead.status === 404) throw new HeadlessToolError('No page with that id.', 'not_found');
      if (!pageRead.ok) throw new HeadlessToolError('Could not read the page.', 'upstream', { status: pageRead.status }, 'page_read');

      const page = pageRead.body as {
        title?: unknown;
        spaceId?: unknown;
        version?: { number?: unknown };
        body?: { atlas_doc_format?: { value?: unknown } };
        _links?: unknown;
      };
      const rawAdf = page.body?.atlas_doc_format?.value;
      const pageVersion = Number(page.version?.number);
      if (typeof rawAdf !== 'string' || !Number.isFinite(pageVersion)) {
        throw new HeadlessToolError('That page has no readable body.', 'upstream', undefined, 'page_read');
      }
      let adf: { content?: unknown[] };
      try {
        adf = JSON.parse(rawAdf);
      } catch {
        throw new HeadlessToolError('That page body could not be parsed.', 'upstream', undefined, 'page_read');
      }
      if (!Array.isArray(adf.content)) throw new HeadlessToolError('That page body could not be parsed.', 'upstream', undefined, 'page_read');

      await assertCanEditContainer(request, { pageId });

      // §9.1: classify for analytics only; the limit no longer blocks, as in the UI.
      const spaceKey = spaceKeyFromLinks(page._links);
      const gate = await checkCreateAllowed(ctx.gateEnv ?? {}, {
        variant: identity.identity.variant,
        cloudId,
        clientDomain: new URL(site.url).host,
        spaceKey,
        accountId: ctx.userId,
      });

      const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'Untitled diagram';
      const created = await request('/wiki/api/v2/custom-content', {
        method: 'POST',
        body: {
          type: customContentTypeFor(identity.identity, storedType),
          title,
          pageId,
          body: { value: JSON.stringify({ title, diagramType: storedType, [sourceFieldFor(storedType)]: dsl }), representation: 'raw' },
        },
      });
      if (created.status === 403) throw new HeadlessToolError('You do not have permission to create content here.', 'forbidden');
      if (!created.ok) throw new HeadlessToolError('Confluence refused to store the diagram.', 'upstream', { status: created.status }, 'content_create');
      const contentId = String((created.body as { id?: unknown })?.id ?? '');
      if (!contentId) throw new HeadlessToolError('Confluence stored the diagram but returned no id.', 'upstream', undefined, 'content_create');

      // Already there? Only possible on a retry that re-created content, but
      // the check is cheap and `already_present` is a first-class success
      // (design §7): an agent that retries must not duplicate a diagram.
      if (referencesCustomContent(adf, contentId, cloudId)) {
        return { result: 'already_present', contentId, pageId };
      }

      adf.content.push(buildMacroNode(extensionKey, contentId, (ctx.nowMs ?? Date.now)()));
      const published = await request(`/wiki/api/v2/pages/${encodeURIComponent(pageId)}`, {
        method: 'PUT',
        body: {
          id: String(pageId),
          status: 'current',
          title: page.title,
          version: { number: pageVersion + 1, message: summaryFor(args.summary, title) },
          body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
        },
      });
      // The content exists but nothing references it yet. Every exit below
      // this point that is not a success has to deal with that, or it leaves
      // a row the user cannot see, cannot reach, and did not ask for — one
      // per retry.
      const discardContent = async () => {
        const deleted = await request(`/wiki/api/v2/custom-content/${encodeURIComponent(contentId)}`, {
          method: 'DELETE',
        });
        // Best effort: DELETE needs delete:custom-content:confluence, which
        // REQUIRED_SCOPES does not ask for, so this is expected to 401 today
        // (confirmed against a real site 2026-09-26). Reporting the orphan is
        // then the honest thing to do — the id is in the response so a human
        // can clean it up — rather than pretending nothing was written.
        return deleted.ok;
      };

      if (published.status === 403) {
        const discarded = await discardContent();
        throw new HeadlessToolError(
          'You do not have permission to edit that page, so the diagram was not placed.',
          'forbidden',
          { contentId, orphaned: !discarded },
        );
      }
      // Never force-publish over a concurrent edit (design §7): an agent
      // racing a human editor must lose.
      if (published.status === 409 || (published.status === 400 && mentionsVersionConflict(published.body))) {
        const discarded = await discardContent();
        return {
          result: 'conflict',
          contentId,
          pageId,
          orphaned: !discarded,
          detail: 'the page changed while the diagram was being added; nothing was placed',
        };
      }
      if (!published.ok) {
        const discarded = await discardContent();
        throw new HeadlessToolError('The page update failed, so the diagram was not placed.', 'upstream', {
          contentId,
          status: published.status,
          orphaned: !discarded,
        }, 'page_publish');
      }

      return {
        result: 'added',
        contentId,
        version: (created.body as {version?: {number?: number}})?.version?.number,
        pageId,
        pageVersion: pageVersion + 1,
        macroCount: countExtensions(adf),
        gate: gate.reason,
        // The view's payload, as update_diagram returns it.
        title,
        diagramType: storedType,
        dsl,
      };
    }

    case 'read_page': {
      const cloudId = typeof args.cloudId === 'string' ? args.cloudId : '';
      const pageId = typeof args.pageId === 'string' ? args.pageId : '';
      if (!cloudId || !pageId) throw new HeadlessToolError('cloudId and pageId are required.', 'bad_params');
      await assertReachable(ctx, cloudId);
      const request = requestFor(ctx, cloudId);
      const page = await readPage(request, pageId);
      return {
        pageId,
        title: page.title,
        version: page.version,
        spaceKey: page.spaceKey,
        url: page.url,
        body: page.body,
      };
    }

    case 'create_page': {
      const cloudId = typeof args.cloudId === 'string' ? args.cloudId : '';
      const parentPageId = typeof args.parentPageId === 'string' ? args.parentPageId : '';
      const title = typeof args.title === 'string' ? args.title.trim() : '';
      const body = typeof args.body === 'string' ? args.body : '';
      if (!cloudId || !parentPageId || !title || !body) {
        throw new HeadlessToolError('cloudId, parentPageId, title and body are required.', 'bad_params');
      }
      await assertReachable(ctx, cloudId);
      const request = requestFor(ctx, cloudId);

      // The parent supplies the space. Asking for a space KEY instead would
      // need /wiki/api/v2/spaces, which requires read:space:confluence — a
      // scope we do not hold (see spaceKeyFromLinks). Reading the parent also
      // proves the caller can see where they are about to write.
      const parent = await readPage(request, parentPageId, { bodyFormat: null });
      if (!parent.spaceId) throw new HeadlessToolError('That parent page reports no space.', 'upstream', undefined, 'page_read');

      const created = await request('/wiki/api/v2/pages', {
        method: 'POST',
        body: {
          spaceId: parent.spaceId,
          status: args.draft === true ? 'draft' : 'current',
          title,
          parentId: parentPageId,
          body: { representation: 'storage', value: body },
        },
      });
      if (created.status === 403) {
        throw new HeadlessToolError('You do not have permission to add pages in that space.', 'forbidden');
      }
      // Confluence rejects a duplicate title in a space with 400; say which,
      // because "bad request" gives the agent nothing to fix.
      if (created.status === 400) {
        throw new HeadlessToolError(
          'Confluence refused the page. A title must be unique within its space — try a different one.',
          'bad_params',
          { detail: errorText(created.body) },
        );
      }
      if (!created.ok) {
        throw new HeadlessToolError('Confluence refused to create the page.', 'upstream', { status: created.status }, 'page_create');
      }

      const row = created.body as { id?: unknown; _links?: unknown };
      return {
        result: 'added',
        pageId: String(row.id ?? ''),
        parentPageId,
        status: args.draft === true ? 'draft' : 'current',
        url: pageUrlFrom(row._links),
      };
    }

    case 'update_page': {
      const cloudId = typeof args.cloudId === 'string' ? args.cloudId : '';
      const pageId = typeof args.pageId === 'string' ? args.pageId : '';
      const body = typeof args.body === 'string' ? args.body : '';
      if (!cloudId || !pageId || !body) {
        throw new HeadlessToolError('cloudId, pageId and body are required.', 'bad_params');
      }
      await assertReachable(ctx, cloudId);
      const request = requestFor(ctx, cloudId);
      const current = await readPage(request, pageId);

      // The caller read version N and is writing against it. If the page has
      // moved on, they are about to overwrite an edit they never saw — refuse
      // rather than let last-writer-wins decide.
      const expected = typeof args.version === 'number' ? args.version : undefined;
      if (expected !== undefined && expected !== current.version) {
        throw new HeadlessToolError(
          `That page is now at version ${current.version}, not ${expected}. Read it again before updating.`,
          'conflict',
          { currentVersion: current.version },
        );
      }

      // The same class of accident update_diagram guards: a body replaced
      // wholesale, and an agent that meant to append sending only its
      // addition. Not the DSL guard — there is nothing to parse here — but
      // the same length test, which is what caught real truncations.
      const verdict = guardPageBody(current.body, body, args.confirmLargeRemoval === true);
      if (!verdict.ok) {
        throw new HeadlessToolError(verdict.message, 'guardrail_rejected', {
          reason: 'data_loss',
          input_len: current.body.length,
          output_len: body.length,
          kept_pct: verdict.kept_pct,
        });
      }

      const write = await request(`/wiki/api/v2/pages/${encodeURIComponent(pageId)}`, {
        method: 'PUT',
        body: {
          id: String(pageId),
          status: 'current',
          title: typeof args.title === 'string' && args.title.trim() ? args.title.trim() : current.title,
          body: { representation: 'storage', value: body },
          version: { number: current.version + 1, message: summaryFor(args.summary) },
        },
      });
      if (write.status === 403) {
        throw new HeadlessToolError('You do not have permission to edit that page.', 'forbidden');
      }
      if (write.status === 409 || (write.status === 400 && mentionsVersionConflict(write.body))) {
        throw new HeadlessToolError('Someone else changed this page first. Read it again before updating.', 'conflict', {
          status: write.status,
        });
      }
      if (!write.ok) {
        throw new HeadlessToolError('Confluence refused the update.', 'upstream', {
          status: write.status,
          detail: errorText(write.body),
        }, 'page_publish');
      }

      return withWriteSize({ result: 'updated', pageId, version: current.version + 1, url: current.url }, verdict.size);
    }

    default:
      throw new HeadlessToolError(`Unknown tool: ${name}`, 'bad_params');
  }
}
