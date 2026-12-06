// The payload an editor modal sends to its opener's onClose after a save that
// completed. A plain view.close() (Cancel, the modal X, a failed save) sends
// nothing, so the opener can tell a saved close from any other close and
// avoid a false "saved" message (ADR-0013 P1, IMPACT-MAP F01).

export const SAVED_CLOSE_ACTION = 'saved';

export interface SavedClosePayload {
  action: typeof SAVED_CLOSE_ACTION;
  customContentId: string;
}

export function savedClosePayload(customContentId: string | number): SavedClosePayload {
  return { action: SAVED_CLOSE_ACTION, customContentId: String(customContentId) };
}

// view.submit({ config: { customContentId } }) also reaches a Modal's onClose
// with its payload, and it is only called after a save.
export function isSavedClose(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const p = payload as { action?: unknown; config?: { customContentId?: unknown } };
  if (p.action === SAVED_CLOSE_ACTION) return true;
  return !!p.config?.customContentId;
}
