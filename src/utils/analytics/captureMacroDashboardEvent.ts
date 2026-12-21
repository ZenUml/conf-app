import forgeGlobal from '@/model/globals/forgeGlobal';
import { MACRO_DASHBOARD_BATCH, MACRO_DASHBOARD_BATCH_LIMIT, type MacroDashboardEvent, type MacroDashboardReceipt } from '@/lib/macroDashboardEvents';
import { callRemote } from '@/utils/requestUtil';

const sydneyDate = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', dateStyle: 'short' });
const DEBOUNCE_MS = 2_000;
const MAX_WAIT_MS = 4_000;
const QUEUE_TTL_MS = 30_000;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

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

async function flush(lockKey: string, queueKey: string) {
  const ready = await navigator.locks.request(lockKey, () => {
    const queue = readQueue(queueKey);
    if (!queue) return null;
    const now = Date.now();
    if (queue.dueAt > now) return queue.dueAt - now;
    localStorage.removeItem(queueKey);
    return now - queue.openedAt < QUEUE_TTL_MS ? queue.receipts : null;
  });
  if (typeof ready === 'number') {
    scheduleFlush(lockKey, queueKey, ready);
    return;
  }
  if (!ready) return;

  // Only the frame that drained the shared page queue owns these POSTs.
  for (let offset = 0; offset < ready.length; offset += MACRO_DASHBOARD_BATCH_LIMIT) {
    await post(ready.slice(offset, offset + MACRO_DASHBOARD_BATCH_LIMIT)).catch(logFailure);
  }
}

function logFailure() {
  console.debug('[macro dashboard] capture failed');
}

function scheduleFlush(lockKey: string, queueKey: string, delay = DEBOUNCE_MS) {
  if (timers.has(queueKey)) return;
  timers.set(queueKey, setTimeout(() => {
    timers.delete(queueKey);
    void flush(lockKey, queueKey).catch(logFailure);
  }, delay));
}

async function queueView(cloudId: string, pageId: string, accountId: string, macroId: string, receipt: MacroDashboardReceipt) {
  const lockKey = `zenuml.dashboardViews:${cloudId}`;
  const queueKey = `zenuml.dashboardPending:${JSON.stringify([cloudId, pageId, accountId])}`;
  const added = await navigator.locks?.request(lockKey, () => {
    const now = Date.now();
    const prefix = `${sydneyDate.format(now)}\n`;
    const stored = localStorage.getItem(lockKey);
    const seen = new Set<string>(stored?.startsWith(prefix) ? JSON.parse(stored.slice(prefix.length)) : []);
    if (seen.has(macroId)) return false;

    const existing = readQueue(queueKey);
    const queue = existing && now - existing.openedAt < QUEUE_TTL_MS
      ? existing
      : { openedAt: now, dueAt: now, receipts: [] };
    queue.dueAt = Math.min(now + DEBOUNCE_MS, queue.openedAt + MAX_WAIT_MS);
    queue.receipts.push(receipt);
    localStorage.setItem(queueKey, JSON.stringify(queue));

    seen.add(macroId);
    localStorage.setItem(lockKey, prefix + JSON.stringify([...seen]));
    return true;
  });
  if (added) scheduleFlush(lockKey, queueKey);
}

async function capture(eventType: MacroDashboardEvent) {
  const context = forgeGlobal.forgeContext;
  if (!context?.cloudId || forgeGlobal.isForge === false) return;
  const receipt = { eventType, idempotencyKey: crypto.randomUUID() };
  if (eventType === 'macro_viewed') {
    if (!context.localId) return;
    await queueView(
      context.cloudId, context.extension?.content?.id ?? context.localId,
      context.accountId ?? '', context.localId, receipt,
    );
  } else {
    // Publish may tear down the editor iframe. Dispatch its receipt immediately.
    await post([receipt]);
  }
}

/** Start capture outside the render/save promise chain. The FIT supplies identity. */
export function captureMacroDashboardEvent(eventType: MacroDashboardEvent): void {
  void capture(eventType).catch(logFailure);
}
