// "Keep on page" for a NEW diagram whose custom-content create reached its
// final failure (after the automatic retries). Owner invariant 2026-12-05:
//   1. the custom-content write always finishes before view.submit;
//   2. the local draft is written synchronously and verified BEFORE
//      view.submit;
//   3. view.submit is the last call: it can close the dialog and destroy the
//      iframe, so nothing essential may run after it, and no save is retried
//      in the background.
import { pendingMacroConfig } from '@/model/pendingDiagram';

export type KeepOnPageResult = 'submitted' | 'draft-failed' | 'submit-failed';

export interface KeepOnPageInput {
  draftKey: string;
  /** Author account id, stored in the macro config (no display name). */
  addedBy?: string;
  /** Synchronous draft write + read-back for this draftKey. */
  writeDraft: (draftKey: string) => boolean;
  /** Forge view.submit. */
  submit: (payload: Record<string, string>) => Promise<unknown>;
  extraConfig?: Record<string, string | undefined>;
}

export async function keepOnPage(input: KeepOnPageInput): Promise<KeepOnPageResult> {
  if (!input.writeDraft(input.draftKey)) return 'draft-failed';
  const config = pendingMacroConfig(input.draftKey, {
    ...input.extraConfig,
    addedBy: input.addedBy,
    addedAt: new Date().toISOString(),
  });
  try {
    await input.submit(config);
    return 'submitted';
  } catch {
    return 'submit-failed';
  }
}
