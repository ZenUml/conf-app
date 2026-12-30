import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const endpoints = [
  'https://conf-lite.zenuml.com/forge-page-capture',
  'https://conf-full.zenuml.com/forge-page-capture',
];
const cloudIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

function mask(value, log) {
  const escaped = value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  log(`::add-mask::${escaped}`);
}

async function check(fetchImpl, log, endpoint, method, headers, { cloudId, body, expected }) {
  const url = new URL(endpoint);
  if (cloudId) url.searchParams.set('cloudId', cloudId);
  let status = '---';
  let passed = false;
  try {
    const response = await fetchImpl(url, {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    status = response.status;
    if (status === 200) {
      const data = await response.json();
      passed = Object.entries(expected).every(([key, value]) => data?.[key] === value);
    } else {
      await response.body?.cancel();
    }
  } catch {
    // Transport and JSON errors can contain the private query or server response.
  }
  log(`${method} ${endpoint} ${status} ${passed ? 'PASS' : 'FAIL'}`);
  return passed;
}

export async function verifyCapture({ secret, originalCloudIds, fetchImpl = fetch, log = console.log }) {
  const ids = (originalCloudIds ?? '').trim().split(/\s+/);
  if (!secret || new Set(ids).size !== 9 || ids.length !== 9 || ids.some(id => !cloudIdPattern.test(id))) {
    for (const endpoint of endpoints) log(`GET ${endpoint} --- FAIL`);
    return false;
  }

  mask(secret, log);
  for (const id of ids) mask(id, log);
  const auth = { 'X-Page-Capture-Token': secret };

  const denied = [];
  for (const endpoint of endpoints) {
    for (const cloudId of ids) {
      denied.push(await check(fetchImpl, log, endpoint, 'GET', auth, {
        cloudId,
        expected: { allowed: false },
      }));
    }
  }
  if (!denied.every(Boolean)) return false;

  // The POST fixture has no original tenant, page ID or content.
  const body = JSON.stringify({
    cloudId: randomUUID(),
    contentId: `synthetic-capture-probe-${randomUUID()}`,
    contentType: 'page',
    versionNumber: 1,
    capturedAt: new Date().toISOString(),
    body: { value: '<p>Synthetic capture verification</p>', representation: 'storage' },
  });
  const posts = [];
  for (const endpoint of endpoints) {
    posts.push(await check(fetchImpl, log, endpoint, 'POST', { ...auth, 'Content-Type': 'application/json' }, {
      body,
      expected: { stored: false, reason: 'domain_not_allowed' },
    }));
  }
  return posts.every(Boolean);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const passed = await verifyCapture({
    secret: process.env.PAGE_CAPTURE_SECRET_PROD,
    originalCloudIds: process.env.PAGE_CAPTURE_PROBE_CLOUD_IDS,
  });
  if (!passed) process.exitCode = 1;
}
