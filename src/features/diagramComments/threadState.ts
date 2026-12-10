// What Confluence comments cannot hold for a diagram thread (#1047, pins):
// whether it is resolved, and where its pin was moved to. Both live in ONE
// page property on the host page, keyed by the thread's comment id.
//
// Why a page property: only the comment's author and space admins may write a
// property on a comment (checked on full-stg 2026-12-10, a page editor got 403),
// so a page editor could not resolve someone else's thread. A page property is
// writable by anyone who can edit the page, creates no page version, and is
// invisible in the page.
//
// Several readers can write at once. Each write re-reads the property, changes
// only its own entry, and writes with the next version number; on a version
// conflict it starts again from a fresh read. It never writes a whole map built
// from an older read.
import { requestConfluenceJson } from '@/utils/byline/confluenceRequest';
import { readPinPosition, type PinPosition } from '@/features/diagramLink/linkReveal';
import { ConfluenceStatusError, type CommentHost } from './confluenceComments';

export const THREAD_STATE_KEY = 'zenuml-diagram-comments';

export interface ThreadEntry {
  resolved?: { by: string; at: string };
  /** Where the pin was moved to; overrides the position in the comment's link. */
  pin?: PinPosition;
}

export interface ThreadState {
  threads: Record<string, ThreadEntry>;
}

interface StoredProperty {
  id: string;
  version: { number: number };
  value: ThreadState;
}

const MAX_ATTEMPTS = 5;
const collection = (host: CommentHost) => (host.kind === 'blogpost' ? 'blogposts' : 'pages');
const propertiesUrl = (host: CommentHost) => `/wiki/api/v2/${collection(host)}/${host.id}/properties`;

function readEntry(value: unknown): ThreadEntry | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { resolved?: { by?: unknown; at?: unknown }; pin?: unknown };
  const resolved = raw.resolved && typeof raw.resolved.by === 'string' && typeof raw.resolved.at === 'string'
    ? { by: raw.resolved.by, at: raw.resolved.at }
    : undefined;
  const pin = raw.pin === undefined ? null : readPinPosition(raw.pin);
  if (!resolved && !pin) return null;
  return { ...(resolved ? { resolved } : {}), ...(pin ? { pin } : {}) };
}

/** The stored value, keeping only well-formed entries: any page editor can write this property. */
function normalise(value: unknown): ThreadState {
  const threads = (value as ThreadState | undefined)?.threads;
  const out: Record<string, ThreadEntry> = {};
  if (threads && typeof threads === 'object') {
    for (const [id, raw] of Object.entries(threads)) {
      const entry = readEntry(raw);
      if (entry) out[id] = entry;
    }
  }
  return { threads: out };
}

async function readStored(host: CommentHost): Promise<StoredProperty | null> {
  const url = `${propertiesUrl(host)}?key=${THREAD_STATE_KEY}`;
  const res = await requestConfluenceJson(url, 'GET');
  if (!res.ok) throw new ConfluenceStatusError(res.status, url);
  const data = (await res.json()) as { results: StoredProperty[] };
  const found = data.results[0];
  return found ? { ...found, value: normalise(found.value) } : null;
}

/** The threads' resolved state and moved pins on this page. Empty when nothing was ever written. */
export async function readThreadState(host: CommentHost): Promise<ThreadState> {
  return (await readStored(host))?.value ?? { threads: {} };
}

/**
 * The next state: `change` applied to one entry, and, when `liveIds` is given,
 * entries for comments that no longer exist dropped. `liveIds` must come from
 * a complete read of the page's diagram threads (every diagram, every page of
 * results); a partial list would delete other diagrams' entries.
 */
export function nextThreadState(
  current: ThreadState,
  commentId: string,
  change: (entry: ThreadEntry) => ThreadEntry,
  liveIds: ReadonlySet<string> | null,
): ThreadState {
  const threads: Record<string, ThreadEntry> = {};
  for (const [id, entry] of Object.entries(current.threads)) {
    if (!liveIds || liveIds.has(id)) threads[id] = entry;
  }
  const entry = change({ ...(threads[commentId] ?? {}) });
  if (entry.resolved || entry.pin) threads[commentId] = entry;
  else delete threads[commentId];
  return { threads };
}

/**
 * Change one thread's entry, retrying from a fresh read when another reader wrote first.
 *
 * `readLiveIds` (null: no pruning) is called in every attempt AFTER the
 * property read. An entry is written only after its comment exists, so every
 * entry in the property just read has its comment in the ids read next, and a
 * thread posted by another reader meanwhile is never pruned.
 */
export async function updateThreadEntry(
  host: CommentHost,
  commentId: string,
  change: (entry: ThreadEntry) => ThreadEntry,
  readLiveIds: (() => Promise<ReadonlySet<string> | null>) | null,
): Promise<ThreadState> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const stored = await readStored(host);
    const liveIds = readLiveIds ? await readLiveIds() : null;
    const value = nextThreadState(stored?.value ?? { threads: {} }, commentId, change, liveIds);
    const res = stored
      ? await requestConfluenceJson(`${propertiesUrl(host)}/${stored.id}`, 'PUT', {
          key: THREAD_STATE_KEY,
          value,
          version: { number: stored.version.number + 1, message: '' },
        })
      : await requestConfluenceJson(propertiesUrl(host), 'POST', { key: THREAD_STATE_KEY, value });
    if (res.ok) return value;
    // 409 (checked on full-stg 2026-12-10): an update on an outdated version, or a
    // create that lost the race to another create ("already exists"). Read again.
    if (res.status !== 409) throw new ConfluenceStatusError(res.status, propertiesUrl(host));
  }
  throw new Error(`diagram comments: page property still conflicting after ${MAX_ATTEMPTS} attempts`);
}
