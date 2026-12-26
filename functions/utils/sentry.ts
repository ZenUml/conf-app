import * as Sentry from "@sentry/cloudflare";

// Re-export the Sentry functions that we need
export const { captureException, captureMessage, setTag, setTags, setUser } = Sentry;

/**
 * Capture an error with Sentry
 * @param err The error to capture
 */
export function captureError(err: unknown): void {
  captureException(err);
}
