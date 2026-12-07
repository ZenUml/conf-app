import { createHash } from 'node:crypto';

// Server-side Mixpanel events of the sample page. Same transport as
// trackExportEvent in src/export.js: /import with the project token from the
// Forge variable MIXPANEL_TOKEN (set per variant in production by release.yml;
// staging sets MIXPANEL_DISABLED). These events are never sampled: one per
// installation, or one per sample page.
//
// Never throws: analytics must not change the outcome of the trigger.

function insertId(parts) {
  // Mixpanel: at most 36 alphanumerics or hyphens. Deterministic, so a Forge
  // retry or a duplicate delivery of the same outcome dedupes.
  return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32);
}

/**
 * @param {string} eventName
 * @param {string} distinctId
 * @param {Record<string, unknown>} properties
 * @param {string[]} dedupe parts of the deterministic $insert_id
 */
export async function trackSamplePageEvent(eventName, distinctId, properties, dedupe) {
  // One line per event (a handful per site, ever), so the payload can be
  // checked in Forge logs where Mixpanel is disabled or has no token.
  console.log(JSON.stringify({ analytics: eventName, ...properties }));
  if (process.env.MIXPANEL_DISABLED === 'true') return;
  const token = process.env.MIXPANEL_TOKEN;
  if (!token) return;
  try {
    const body = JSON.stringify([
      {
        event: eventName,
        properties: {
          token,
          time: Math.floor(Date.now() / 1000),
          distinct_id: distinctId,
          $insert_id: insertId([eventName, ...dedupe]),
          source: 'forge_sample_page',
          feature_area: 'sample_page',
          surface: 'forge_trigger',
          ...properties,
        },
      },
    ]);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetch('https://api.mixpanel.com/import?strict=1', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${btoa(`${token}:`)}`,
        },
        body,
        signal: controller.signal,
      });
      if (!res.ok) console.warn(`[sample-page] Mixpanel import failed (${res.status})`);
    } finally {
      clearTimeout(timeout);
    }
  } catch (e) {
    console.warn('[sample-page] analytics error:', e && e.message);
  }
}
