// Per-page lookup of whether the currently-loaded macro lives on a Diagramly
// demo page. The backend tags the page on creation with a
// `diagramly-demo-page` page property (see createDemoPage.js → tagDemoPage).
// Frontend reads it once per page id and caches in-memory so the per-view
// network cost is paid at most once per session.
//
// Used by trackAnalyticsEvent to enrich macro_* payloads with
// `is_demo_page: true` / `is_sample_page: true` so analysts can filter demo and
// sample pages in or out of engagement and funnel readings.

import forgeGlobal from "@/model/globals/forgeGlobal";
import { forgeRequest } from "@/utils/requestUtil";

const DEMO_PROPERTY_KEY = "diagramly-demo-page";
// Written by the Forge sample-page function (src/sample-page.js) on the one
// sample page it creates per newly installed site.
const SAMPLE_PROPERTY_KEY = "zenuml-sample-page";

export interface PageMarkers {
  demo: boolean;
  sample: boolean;
}

const NONE: PageMarkers = { demo: false, sample: false };
const cache = new Map<string, PageMarkers | Promise<PageMarkers>>();

function getCurrentPageId(): string | undefined {
  // Forge macro context carries the page id under extension.content.id.
  // forgeGlobal is typed `any` (see model/globals/forgeGlobal.ts), so this
  // chain never actually type-errors — no @ts-expect-error needed here.
  return forgeGlobal.forgeContext?.extension?.content?.id;
}

// One request reads every marker: the properties list holds a handful of keys
// per page, so filtering by key would cost a request per marker instead.
async function fetchPageMarkers(pageId: string): Promise<PageMarkers> {
  try {
    const body = await forgeRequest(`/wiki/api/v2/pages/${pageId}/properties?limit=50`);
    const results: Array<{ key?: string; value?: any }> = (body && body.results) || [];
    const value = (key: string) => results.find((p) => p && p.key === key)?.value;
    return {
      demo: value(DEMO_PROPERTY_KEY)?.isDemoPage === true,
      sample: value(SAMPLE_PROPERTY_KEY)?.samplePage === true,
    };
  } catch {
    return NONE;
  }
}

export function getCurrentPageMarkers(): Promise<PageMarkers> {
  const pageId = getCurrentPageId();
  if (!pageId) return Promise.resolve(NONE);
  const cached = cache.get(pageId);
  if (cached !== undefined) {
    return cached instanceof Promise ? cached : Promise.resolve(cached);
  }
  const p = fetchPageMarkers(pageId);
  cache.set(pageId, p);
  // fetchPageMarkers catches internally — p never rejects.
  p.then((m) => cache.set(pageId, m));
  return p;
}

export async function isCurrentPageDemoPage(): Promise<boolean> {
  return (await getCurrentPageMarkers()).demo;
}

// Test helper.
export function _resetDemoPageStatusCache(): void {
  cache.clear();
}
