// ADR-0013 5.1 for both editors (Diagram/code and Graph): the content write
// failed after the silent retries. Keep a proven local copy, then commit the
// macro and let the editor close:
// - new diagram on a submittable surface: view.submit({draftKey}) — a flagged
//   macro (draftKey, no content id, no uuid);
// - edit of a macro found by draftKey on a submittable surface: bind it;
// - everything else: view.close() (the macro config already names the content).
// Nothing runs after the commit.

import EventBus from '@/EventBus';
import { DataSource } from '@/model/Diagram/Diagram';
import { getView, isConfiguring, isInserting } from '@/model/globals/forgeGlobal';
import { markEditorSaved } from '@/utils/analytics/editorCloseOutcome';
import { trackBeforeCommit } from '@/utils/analytics/trackAnalyticsEvent';
import { endEditJourneyBeforeCommit, getEditJourneyId } from '@/utils/journeyTracking';
import { commitFailedPublish, type FailedPublishResult } from './publishCommit';

export interface EditorFailedPublishInput {
  diagram: any;
  context: any;
  macroType: string;
  draftKey?: string;
  boundByDraftKey: boolean;
  pageId?: string;
  baseVersion?: number;
  /** Extra macro config the editor keeps on every submit (Graph: editor mode). */
  extraConfig?: Record<string, string | undefined>;
  /**
   * The macro config already names content (a customContentId or a legacy
   * uuid). A failed create there (a copy, a legacy migration) must not be
   * committed as a flagged macro: replacing the config would drop what other
   * people see today (P4).
   */
  configReferencesContent: boolean;
  error: unknown;
  /** E1 (proven missing permission): the copy starts Failed. */
  failure?: 'no_create_permission';
  /**
   * An analytics send already started for this failure (macro_save_failed);
   * awaited with the journey end, inside the same commit deadline.
   */
  sentBeforeCommit?: Promise<void>;
}

export type EditorFailedPublishResult = FailedPublishResult | 'not-committable';

export async function commitEditorPublishAfterFailedWrite(input: EditorFailedPublishInput): Promise<EditorFailedPublishResult> {
  const diagram = input.diagram ?? {};
  const contentId = diagram.id && diagram.source === DataSource.CustomContent && !diagram.isCopy
    ? String(diagram.id)
    : undefined;
  const operation: 'create' | 'update' = contentId ? 'update' : 'create';
  if (operation === 'create' && (input.configReferencesContent || diagram.isCopy)) return 'not-committable';
  const draftKey: string | undefined = diagram.draftKey || input.draftKey;
  const [inserting, configuring] = await Promise.all([isInserting(), isConfiguring()]);
  const submittable = !!(inserting || configuring);
  let body: Record<string, any>;
  try {
    body = JSON.parse(JSON.stringify({ ...diagram, ...(operation === 'create' && draftKey ? { draftKey } : {}) }));
  } catch {
    body = { ...diagram };
  }
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.extraConfig ?? {})) if (v !== undefined) extra[k] = v;
  return commitFailedPublish({
    cloudId: input.context?.cloudId,
    accountId: input.context?.accountId,
    pageId: input.pageId,
    macroType: input.macroType,
    operation,
    draftKey,
    contentId,
    baseVersion: input.baseVersion,
    title: diagram.title || '',
    body,
    error: input.error,
    failure: input.failure,
    track: trackBeforeCommit,
    beforeCommit: () => {
      // The local copy now holds the work: clear the typing draft, and do not
      // let the close-outcome tracker call this a cancel.
      markEditorSaved();
      EventBus.$emit('publish-committing', contentId ?? '');
      // Sent by sendBeacon and awaited (bounded) before the commit: the
      // forced-failure Publish on zenuml 2026-12-07 lost macro_authoring_ended.
      const journeyEnded = getEditJourneyId() ? endEditJourneyBeforeCommit('saved') : undefined;
      return Promise.all([input.sentBeforeCommit, journeyEnded]).then(() => undefined);
    },
    commit: async () => {
      const view = await getView();
      const updatedAt = new Date().toISOString();
      if (submittable && operation === 'create' && draftKey) {
        return view.submit({ config: { ...extra, draftKey, updatedAt } });
      }
      if (submittable && operation === 'update' && input.boundByDraftKey && contentId) {
        return view.submit({ config: { ...extra, customContentId: contentId, ...(draftKey ? { draftKey } : {}), updatedAt } });
      }
      return view.close();
    },
  });
}
