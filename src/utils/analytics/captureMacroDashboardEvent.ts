import forgeGlobal from '@/model/globals/forgeGlobal';
import { MACRO_DASHBOARD_BATCH, MACRO_DASHBOARD_BATCH_LIMIT, type MacroDashboardEvent, type MacroDashboardReceipt } from '@/lib/macroDashboardEvents';
import { callRemote } from '@/utils/requestUtil';

const sydneyDate = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', dateStyle: 'short' });
const DEBOUNCE_MS = 2_000;
const MAX_WAIT_MS = 4_000;
interface PendingPage {
  lockKey: string;
  timer?: ReturnType<typeof setTimeout>;
}

const pendingPages = new Map<string, PendingPage>();
let observingVisibility = false;

interface ViewQueue {
  openedAt: number;
  dueAt: number;
  receipts: MacroDashboardReceipt[];
}

function readQueue(queueKey: string): ViewQueue | null {
  const raw = localStorage.getItem(queueKey);
  return raw ? JSON.parse(raw) as ViewQueue : null;
}

async function post(receipts: MacroDashboardReceipt[]) {
  await callRemote('/forge-user-behavior', 'POST', { eventType: MACRO_DASHBOARD_BATCH, events: receipts });
}

async function flush(lockKey: string, queueKey: string, force: boolean) {
  // The page lock spans delivery. Claiming a view only needs the site lock,
  // so it can continue while the request is in flight.
  await navigator.locks.request(queueKey, async () => {
    const queue = await navigator.locks.request(lockKey, () => {
      const stored = readQueue(queueKey);
      if (!stored) forgetPage(queueKey);
      return stored;
    });
    if (!queue) return;
    const delay = queue.dueAt - Date.now();
    if (!force && delay > 0) {
      scheduleFlush(lockKey, queueKey, delay);
      return;
    }

    // Keep receipts until the server acknowledges them. If this iframe is
    // destroyed mid-flight, the next iframe retries the same UUIDs.
    for (let offset = 0; offset < queue.receipts.length; offset += MACRO_DASHBOARD_BATCH_LIMIT) {
      const batch = queue.receipts.slice(offset, offset + MACRO_DASHBOARD_BATCH_LIMIT);
      await post(batch);
      await navigator.locks.request(lockKey, () => {
        const current = readQueue(queueKey);
        if (!current) return;
        const acknowledged = new Set(batch.map(({ idempotencyKey }) => idempotencyKey));
        current.receipts = current.receipts.filter(({ idempotencyKey }) => !acknowledged.has(idempotencyKey));
        if (current.receipts.length) {
          localStorage.setItem(queueKey, JSON.stringify(current));
        } else {
          localStorage.removeItem(queueKey);
          forgetPage(queueKey);
        }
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
  void flush(page.lockKey, queueKey, force).catch(logFailure);
}

function flushOnHide() {
  if (document.visibilityState !== 'hidden') return;
  for (const [queueKey, page] of pendingPages) dispatch(queueKey, page, true);
}

function scheduleFlush(lockKey: string, queueKey: string, delay: number) {
  if (!observingVisibility) {
    document.addEventListener('visibilitychange', flushOnHide);
    observingVisibility = true;
  }
  const page: PendingPage = pendingPages.get(queueKey) ?? { lockKey };
  pendingPages.set(queueKey, page);
  if (page.timer !== undefined) return;
  page.timer = setTimeout(() => dispatch(queueKey, page, false), Math.max(0, delay));
}

async function queueView(cloudId: string, pageId: string, accountId: string, macroId: string) {
  const lockKey = `zenuml.dashboardViews:${cloudId}`;
  const queueKey = `zenuml.dashboardPending:${JSON.stringify([cloudId, pageId, accountId])}`;
  const dueAt = await navigator.locks?.request(lockKey, () => {
    const now = Date.now();
    const existing = readQueue(queueKey);
    const prefix = `${sydneyDate.format(now)}\n`;
    const stored = localStorage.getItem(lockKey);
    const seen = new Set<string>(stored?.startsWith(prefix) ? JSON.parse(stored.slice(prefix.length)) : []);
    if (seen.has(macroId)) return existing?.dueAt;

    const queue = existing ?? { openedAt: now, dueAt: now, receipts: [] };
    queue.dueAt = Math.min(now + DEBOUNCE_MS, queue.openedAt + MAX_WAIT_MS);
    queue.receipts.push({ eventType: 'macro_viewed', idempotencyKey: crypto.randomUUID() });
    localStorage.setItem(queueKey, JSON.stringify(queue));

    seen.add(macroId);
    localStorage.setItem(lockKey, prefix + JSON.stringify([...seen]));
    return queue.dueAt;
  });
  if (dueAt !== undefined) scheduleFlush(lockKey, queueKey, dueAt - Date.now());
}

async function capture(eventType: MacroDashboardEvent) {
  const context = forgeGlobal.forgeContext;
  if (!context?.cloudId || forgeGlobal.isForge === false) return;
  if (eventType === 'macro_viewed') {
    if (!context.localId) return;
    await queueView(
      context.cloudId, context.extension?.content?.id ?? context.localId,
      context.accountId ?? '', context.localId,
    );
  } else {
    // Publish may tear down the editor iframe. Dispatch its receipt immediately.
    await post([{ eventType, idempotencyKey: crypto.randomUUID() }]);
  }
}

/** Start capture outside the render/save promise chain. The FIT supplies identity. */
export function captureMacroDashboardEvent(eventType: MacroDashboardEvent): void {
  void capture(eventType).catch(logFailure);
}
