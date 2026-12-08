/**
 * Waits before each quiet retry of the post-editor page re-read in the byline
 * (BylineDiagrams.vue afterEditorClosed). A failed re-read usually recovers in
 * seconds, so the byline retries on its own before it shows any status
 * (ADR-0013 P1, IMPACT-MAP F47). Two retries: 1.5 s, then 4 s.
 */
export const REREAD_RETRY_DELAYS_MS: readonly number[] = [1500, 4000]
