import forgeGlobal from '@/model/globals/forgeGlobal';
import { MACRO_DASHBOARD_BATCH, MACRO_DASHBOARD_BATCH_LIMIT, MACRO_DASHBOARD_MAX_AGE_MS, type MacroDashboardEvent, type MacroDashboardReceipt } from '@/lib/macroDashboardEvents';
import { callRemote } from '@/utils/requestUtil';

const sydneyDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit',
});
const DEBOUNCE_MS = 2_000;
const MAX_WAIT_MS = 4_000;
const BACKOFF_MS = 10 * 60_000;
const loadedAt = Date.now();

interface PendingPage {
  cloudId: string;
  timer?: ReturnType<typeof setTimeout>;
}

const pendingPages = new Map<string, PendingPage>();
let observingVisibility = false;

interface EventQueue {
  openedAt: number;
  dueAt: number;
  receipts: (MacroDashboardReceipt & { sydneyDay: string })[];
}

function readQueue(queueKey: string): EventQueue | null {
  const raw = localStorage.getItem(queueKey);
  return raw ? JSON.parse(raw) as EventQueue : null;
}

function writeQueue(queueKey: string, queue: EventQueue) {
  if (queue.receipts.length) {
    localStorage.setItem(queueKey, JSON.stringify(queue));
  } else {
    localStorage.removeItem(queueKey);
    forgetPage(queueKey);
  }
}

function pruneQueue(queueKey: string, now: number) {
  const queue = readQueue(queueKey);
  if (!queue) return null;
  // Subtract a civil day from the date label, so Sydney DST never shifts the cutoff.
  const midnight = Date.parse(sydneyDate.format(now));
  const yesterday = new Date(midnight - 86_400_000).toISOString().slice(0, 10);
  const receipts = queue.receipts.filter(({ sydneyDay, occurredAt }) =>
    sydneyDay >= yesterday && Date.parse(occurredAt) >= now - MACRO_DASHBOARD_MAX_AGE_MS);
  if (receipts.length !== queue.receipts.length) writeQueue(queueKey, { ...queue, receipts });
  return receipts.length ? { ...queue, receipts } : null;
}

async function post(receipts: MacroDashboardReceipt[]) {
  await callRemote('/forge-user-behavior', 'POST', { eventType: MACRO_DASHBOARD_BATCH, events: receipts });
}

async function flush(cloudId: string, queueKey: string, force: boolean) {
  const claimKey = `zenuml.dashboardViews:${cloudId}`;
  const sendKey = `zenuml.dashboardSend:${cloudId}`;
  // Serialize the send and its backoff across all pages in this browser's site partition.
  await navigator.locks.request(sendKey, async () => {
    const now = Date.now();
    const queue = await navigator.locks.request(claimKey, () => pruneQueue(queueKey, now));
    if (!queue) {
      forgetPage(queueKey);
      return;
    }
    const state = JSON.parse(localStorage.getItem(sendKey) ?? '{}') as {
      nextAttemptAt?: number;
      probeAt?: number;
    };
    if (state.nextAttemptAt !== undefined && now < state.nextAttemptAt) return;
    if (state.probeAt !== undefined && loadedAt <= state.probeAt) return;
    const delay = queue.dueAt - now;
    if (!force && delay > 0) {
      scheduleFlush(cloudId, queueKey, delay);
      return;
    }

    const recovering = state.nextAttemptAt !== undefined;
    const maxReceipts = recovering ? Math.min(MACRO_DASHBOARD_BATCH_LIMIT, queue.receipts.length) : queue.receipts.length;
    for (let offset = 0; offset < maxReceipts; offset += MACRO_DASHBOARD_BATCH_LIMIT) {
      const batch = queue.receipts.slice(offset, offset + MACRO_DASHBOARD_BATCH_LIMIT);
      try {
        await post(batch.map(({ eventType, idempotencyKey, occurredAt }) => ({ eventType, idempotencyKey, occurredAt })));
      } catch (error) {
        localStorage.setItem(sendKey, JSON.stringify({
          nextAttemptAt: Date.now() + BACKOFF_MS,
          probeAt: recovering ? Date.now() : state.probeAt,
        }));
        throw error;
      }
      if (recovering) {
        // Only one probe for the frames already mounted. A later load can drain the queue.
        localStorage.setItem(sendKey, JSON.stringify({ probeAt: Date.now() }));
      }
      await navigator.locks.request(claimKey, () => {
        const current = readQueue(queueKey);
        if (!current) return;
        const acknowledged = new Set(batch.map(({ idempotencyKey }) => idempotencyKey));
        current.receipts = current.receipts.filter(({ idempotencyKey }) => !acknowledged.has(idempotencyKey));
        writeQueue(queueKey, current);
      });
    }
  });
}

function logFailure() {
  console.debug('[macro dashboard] capture failed');
}

function forgetPage(queueKey: string) {
  clearTimeout(pendingPages.get(queueKey)?.timer);
  pendingPages.delete(queueKey);
}

function dispatch(queueKey: string, page: PendingPage, force: boolean) {
  clearTimeout(page.timer);
  page.timer = undefined;
  void flush(page.cloudId, queueKey, force).catch(logFailure);
}

function flushOnHide() {
  if (document.visibilityState !== 'hidden') return;
  for (const [queueKey, page] of pendingPages) dispatch(queueKey, page, true);
}

function scheduleFlush(cloudId: string, queueKey: string, delay: number) {
  if (!observingVisibility) {
    document.addEventListener('visibilitychange', flushOnHide);
    observingVisibility = true;
  }
  const page: PendingPage = pendingPages.get(queueKey) ?? { cloudId };
  pendingPages.set(queueKey, page);
  page.timer ??= setTimeout(() => dispatch(queueKey, page, false), Math.max(0, delay));
  return page;
}

async function capture(eventType: MacroDashboardEvent) {
  const context = forgeGlobal.forgeContext;
  if (!context?.cloudId || forgeGlobal.isForge === false) return;
  const { cloudId, localId, accountId, extension } = context;
  const view = eventType === 'macro_viewed';
  if (view && !localId) return;
  const pageId = extension?.content?.id ?? localId;
  const claimKey = `zenuml.dashboardViews:${cloudId}`;
  const queueKey = `zenuml.dashboardPending:${JSON.stringify([cloudId, pageId, accountId ?? ''])}`;
  const dueAt = await navigator.locks?.request(claimKey, () => {
    const now = Date.now();
    const day = sydneyDate.format(now);
    const existing = pruneQueue(queueKey, now);
    const prefix = `${day}\n`;
    const stored = view ? localStorage.getItem(claimKey) : null;
    const seen = new Set<string>(stored?.startsWith(prefix) ? JSON.parse(stored.slice(prefix.length)) : []);
    if (view && localId && seen.has(localId)) return existing?.dueAt;

    const queue = existing ?? { openedAt: now, dueAt: now, receipts: [] };
    queue.dueAt = view ? Math.min(now + DEBOUNCE_MS, queue.openedAt + MAX_WAIT_MS) : now;
    queue.receipts.push({
      eventType, idempotencyKey: crypto.randomUUID(), occurredAt: new Date(now).toISOString(), sydneyDay: day,
    });
    writeQueue(queueKey, queue);
    if (view && localId) {
      seen.add(localId);
      localStorage.setItem(claimKey, prefix + JSON.stringify([...seen]));
    }
    return queue.dueAt;
  });
  if (dueAt === undefined) return;
  const page = scheduleFlush(cloudId, queueKey, dueAt - Date.now());
  // Publish may tear down the editor iframe. Start delivery immediately when allowed.
  if (!view) dispatch(queueKey, page, true);
}

/** Start capture outside the render/save promise chain. The FIT supplies identity. */
export function captureMacroDashboardEvent(eventType: MacroDashboardEvent): void {
  void capture(eventType).catch(logFailure);
}
