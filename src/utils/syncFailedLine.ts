// Release 2 (owner 2026-12-05): when a save keeps failing with the
// transient-access shape after the automatic retries, the editor stays open
// and shows one neutral line in the existing toast slot. The caller flushes
// the local draft first and shows this line only when that write succeeded.
// The fuller "keep it on the page" design ships later (release 3).
import { toast } from '@/utils/toast';

export const SYNC_FAILED_LINE = "Couldn't sync to Confluence right now. Your changes are kept in this browser.";
const DURATION_MS = 8000;

let visibleUntil = 0;

/** Show the line unless it is already on screen (no stacking). */
export function showSyncFailedLine(): void {
  const now = Date.now();
  if (now < visibleUntil) return;
  visibleUntil = now + DURATION_MS + 300;
  toast({ message: SYNC_FAILED_LINE, duration: DURATION_MS });
}

/** Test seam. */
export function resetSyncFailedLine(): void {
  visibleUntil = 0;
}
