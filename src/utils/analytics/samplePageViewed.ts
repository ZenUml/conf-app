// sample_page_viewed: a macro on the site's sample page loaded.
//
// The sample page's custom content bodies carry `samplePageId` (written by the
// Forge function src/sample-page.js), so recognising the page needs no extra
// Confluence call. A copy of a sample diagram onto another page keeps the field
// but not the page id, so it does not count.
//
// Once per browser per sample page per UTC day: the page has several macros,
// each in its own iframe; distinct viewers are unique distinct_id in Mixpanel.
import forgeGlobal from "@/model/globals/forgeGlobal";
import { trackAnalyticsEvent } from "./trackAnalyticsEvent";

const STORAGE_PREFIX = "zenuml.samplePageViewed.";
const sentInMemory = new Set<string>();

function currentPageId(): string | undefined {
  const id = forgeGlobal.forgeContext?.extension?.content?.id;
  return id === undefined || id === null ? undefined : String(id);
}

function alreadySentToday(pageId: string, day: string): boolean {
  const key = `${pageId}:${day}`;
  if (sentInMemory.has(key)) return true;
  sentInMemory.add(key);
  try {
    if (localStorage.getItem(STORAGE_PREFIX + pageId) === day) return true;
    localStorage.setItem(STORAGE_PREFIX + pageId, day);
  } catch {
    // Storage blocked: the in-memory set still dedupes this iframe.
  }
  return false;
}

/** Returns true when the event was sent. */
export function trackSamplePageViewed(
  diagram: { samplePageId?: unknown } | undefined | null,
  isDisplayMode: boolean,
  now: number = Date.now(),
): boolean {
  const samplePageId = diagram?.samplePageId;
  if (samplePageId === undefined || samplePageId === null || samplePageId === "") return false;
  const pageId = currentPageId();
  if (!pageId || pageId !== String(samplePageId)) return false;
  const day = new Date(now).toISOString().slice(0, 10);
  if (alreadySentToday(pageId, day)) return false;
  trackAnalyticsEvent("sample_page_viewed", {
    feature_area: "sample_page",
    surface: isDisplayMode ? "viewer" : "editor",
    page_id: pageId,
  });
  return true;
}

// Test helper.
export function _resetSamplePageViewed(): void {
  sentInMemory.clear();
}
