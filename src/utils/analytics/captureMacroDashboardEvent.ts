import forgeGlobal from '@/model/globals/forgeGlobal';
import type { MacroDashboardEvent } from '@/lib/macroDashboardEvents';
import { callRemote } from '@/utils/requestUtil';

const sydneyDate = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', dateStyle: 'short' });

function claimView(cloudId: string, macroId: string): Promise<boolean> | undefined {
  const storageKey = `zenuml.dashboardViews:${cloudId}`;
  // Read and update under the same lock across the site's macro iframes.
  return navigator.locks?.request(storageKey, () => {
    const day = sydneyDate.format(Date.now());
    const prefix = `${day}\n`;
    const stored = localStorage.getItem(storageKey);
    const seen = new Set<string>(stored?.startsWith(prefix)
      ? JSON.parse(stored.slice(prefix.length))
      : []);
    if (seen.has(macroId)) return false;

    seen.add(macroId);
    localStorage.setItem(storageKey, prefix + JSON.stringify([...seen]));
    return true;
  });
}

async function send(eventType: MacroDashboardEvent, cloudId?: string, macroId?: string) {
  if (!cloudId) return;
  if (eventType === 'macro_viewed' && (!macroId || !await claimView(cloudId, macroId))) return;
  await callRemote('/forge-user-behavior', 'POST', {
    eventType,
    idempotencyKey: crypto.randomUUID(),
  });
}

/** Start capture outside the render/save promise chain. Identity comes from the FIT. */
export function captureMacroDashboardEvent(eventType: MacroDashboardEvent): void {
  if (forgeGlobal.isForge === false) return;
  const { cloudId, localId } = forgeGlobal.forgeContext ?? {};
  void send(eventType, cloudId, localId).catch(() => {
    console.debug('[macro dashboard] capture failed', eventType);
  });
}
