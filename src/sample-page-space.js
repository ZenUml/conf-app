import api, { route } from '@forge/api';

// Chooses the site's most active space for the sample page: the space with the
// most distinct editors in the last 30 days.
//
// Method (all asApp, read-only):
//   1. v2 pages sorted by -modified-date, up to MAX_PAGE_BATCHES x 250, stopping
//      pagination at the first page older than the window. Each page carries
//      spaceId and version.authorId (the last editor). Keep edit dates from
//      all returned pages for the backfill fallback.
//   2. Count distinct last editors per space.
//   3. Look up the MAX_LOOKUP busiest spaces with >= MIN_EDITORS editors in one
//      call and keep current team spaces (not archived, personal, system,
//      onboarding or sample); then check, in rank order and
//      at most MAX_PERMISSION_CHECKS times, that at least one group can read the
//      space. A space only named users can read is treated as restricted.
//
// Limits: only the last editor of each page counts; at most 1,000 recent pages
// are sampled; only content the app user can see is counted; "a group can
// read" does not prove the group is the site's default users group.

export const WINDOW_DAYS = 30;
export const MIN_EDITORS = 2;
// v2 SpaceType values (Confluence OpenAPI v2, checked 2026-12-07) that are
// ordinary team spaces. Excluded: personal, system, onboarding,
// xflow_sample_space.
const TEAM_SPACE_TYPES = new Set(['global', 'collaboration', 'knowledge_base']);
const PAGE_LIMIT = 250;
const MAX_PAGE_BATCHES = 4;
// Spaces looked up in one v2 /spaces call (type, status) before filtering.
const MAX_LOOKUP = 25;
// Permission checks made, at most, after type/status filtering.
const MAX_PERMISSION_CHECKS = 3;
const MAX_PERMISSION_BATCHES = 4;
const FALLBACK_LIST_LIMIT = 50;
const MAX_FALLBACK_CHECKS = 5;

class ConfluenceError extends Error {
  constructor(what, status) {
    super(`${what} -> ${status}`);
    this.step = what;
    this.status = status;
  }
}

async function getJson(path, what) {
  const res = await api.asApp().requestConfluence(path, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new ConfluenceError(what, res.status);
  return res.json();
}

function nextCursor(body) {
  const next = body && body._links && body._links.next;
  if (!next) return null;
  const m = /[?&]cursor=([^&]+)/.exec(next);
  return m ? decodeURIComponent(m[1]) : null;
}

async function activityBySpace(now) {
  const since = now - WINDOW_DAYS * 86400000;
  const activity = new Map();
  let seen = 0;
  let cursor = null;
  for (let batch = 0; batch < MAX_PAGE_BATCHES; batch++) {
    const path = cursor
      ? route`/wiki/api/v2/pages?sort=-modified-date&status=current&limit=${PAGE_LIMIT}&cursor=${cursor}`
      : route`/wiki/api/v2/pages?sort=-modified-date&status=current&limit=${PAGE_LIMIT}`;
    const body = await getJson(path, 'pages');
    const results = (body && body.results) || [];
    seen += results.length;
    let reachedOld = false;
    for (const page of results) {
      const at = Date.parse(page && page.version && page.version.createdAt);
      if (!Number.isFinite(at) || at < since) reachedOld = true;
      if (!page?.spaceId || !Number.isFinite(at)) continue;
      const key = String(page.spaceId);
      if (!activity.has(key)) activity.set(key, { authors: new Set(), pages: 0, latestEdit: at });
      const e = activity.get(key);
      e.latestEdit = Math.max(e.latestEdit, at);
      if (reachedOld) continue;
      const author = page.version.authorId;
      if (!author) continue;
      e.authors.add(author);
      e.pages += 1;
    }
    cursor = nextCursor(body);
    if (reachedOld || !cursor || results.length === 0) break;
  }
  return { activity, seen };
}

// A group, or an access class wider than admins. Current sites grant team
// space read through the ALL_LICENSED_USERS access class, not a group
// (lite-dev, 2026-12-07); ALL_PRODUCT_ADMINS alone means admins only.
// Only the class observed on a live site; add others when one is seen.
const BROAD_ACCESS_CLASSES = new Set(['ALL_LICENSED_USERS']);

function isBroadReader(principal) {
  if (principal.type === 'group') return true;
  return principal.type === 'access-class' && BROAD_ACCESS_CLASSES.has(String(principal.id));
}

async function groupCanRead(spaceId) {
  let cursor = null;
  for (let batch = 0; batch < MAX_PERMISSION_BATCHES; batch++) {
    const path = cursor
      ? route`/wiki/api/v2/spaces/${spaceId}/permissions?limit=${PAGE_LIMIT}&cursor=${cursor}`
      : route`/wiki/api/v2/spaces/${spaceId}/permissions?limit=${PAGE_LIMIT}`;
    const body = await getJson(path, 'space permissions');
    for (const p of (body && body.results) || []) {
      if (
        p && p.principal && isBroadReader(p.principal) &&
        p.operation && p.operation.key === 'read' && p.operation.targetType === 'space'
      ) {
        return true;
      }
    }
    cursor = nextCursor(body);
    if (!cursor) return false;
  }
  return false;
}

/**
 * @returns {Promise<{ space: {id, key} | null, editors: number, pagesSeen: number,
 *   activity: Map<string, {authors: Set<string>, pages: number, latestEdit: number}> }>}
 *   space is null when none qualifies; pagesSeen counts every page the
 *   listing returned, of any age (0 means the app user sees no content yet).
 *   Throws ConfluenceError (with .status) on API failure.
 */
export async function chooseMostActiveSpace(now = Date.now()) {
  const { activity, seen } = await activityBySpace(now);
  const none = { space: null, editors: 0, pagesSeen: seen, activity };
  const ranked = [...activity.entries()]
    .map(([spaceId, e]) => ({ spaceId, editors: e.authors.size, pages: e.pages }))
    .filter((c) => c.editors >= MIN_EDITORS)
    .sort((a, b) => b.editors - a.editors || b.pages - a.pages || Number(a.spaceId) - Number(b.spaceId))
    .slice(0, MAX_LOOKUP);
  if (ranked.length === 0) return none;

  const ids = ranked.map((c) => c.spaceId).join(',');
  const body = await getJson(route`/wiki/api/v2/spaces?ids=${ids}&limit=${MAX_LOOKUP}`, 'spaces');
  const byId = new Map(((body && body.results) || []).map((s) => [String(s.id), s]));

  const eligible = ranked.filter((c) => {
    const s = byId.get(c.spaceId);
    return s && s.status === 'current' && TEAM_SPACE_TYPES.has(s.type);
  });
  for (const c of eligible.slice(0, MAX_PERMISSION_CHECKS)) {
    if (!(await groupCanRead(c.spaceId))) continue;
    const s = byId.get(c.spaceId);
    return { space: { id: String(s.id), key: s.key }, editors: c.editors, pagesSeen: seen, activity };
  }
  return none;
}

// Backfill only. Reuse the same page listing rather than adding page requests.
// Look up the best known activity by ID so a late key isn't cut off by the
// alphabetical listing. Share one permission budget across both lookups.
export async function chooseFallbackSpace(activity) {
  const editorCount = (id) => activity.get(id)?.authors.size ?? 0;
  const latestEdit = (id) => activity.get(id)?.latestEdit ?? -Infinity;
  const byActivity = (a, b) => editorCount(b) - editorCount(a) || latestEdit(b) - latestEdit(a);
  const checked = new Set();
  async function firstUsable(body) {
    const candidates = ((body && body.results) || [])
      .filter((s) => s.id && s.key && s.status === 'current' && TEAM_SPACE_TYPES.has(s.type))
      .sort((a, b) => byActivity(String(a.id), String(b.id)) || a.key.localeCompare(b.key));
    for (const s of candidates) {
      if (checked.size >= MAX_FALLBACK_CHECKS) break;
      const id = String(s.id);
      if (checked.has(id)) continue;
      checked.add(id);
      const capabilities = await getJson(route`/wiki/api/v2/spaces/${id}/operations`, 'space operations');
      const canCreate = ((capabilities && capabilities.operations) || [])
        .some((op) => op?.operation === 'create' && op.targetType === 'page');
      if (canCreate && (await groupCanRead(id))) {
        return { space: { id, key: s.key }, editors: editorCount(id) };
      }
    }
    return null;
  }

  const ids = [...activity.keys()].sort(byActivity).slice(0, MAX_LOOKUP).join(',');
  if (ids) {
    const body = await getJson(route`/wiki/api/v2/spaces?ids=${ids}&limit=${MAX_LOOKUP}`, 'fallback activity spaces');
    const match = await firstUsable(body);
    if (match || checked.size >= MAX_FALLBACK_CHECKS) return match;
  }
  return firstUsable(await getJson(
    route`/wiki/api/v2/spaces?status=current&sort=key&limit=${FALLBACK_LIST_LIMIT}`,
    'fallback spaces',
  ));
}
