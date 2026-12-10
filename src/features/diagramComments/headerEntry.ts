// The diagram-comments entry in the viewer header (Figma Conf App 07.10, F15
// group). mountFeedback sets the store once comments have started for a reader
// who may comment; GenericViewer reads it to put the Comment button at the end
// of its header row and to turn the title area into the comment-mode hint.
// With the flag off this stays null: no button, no hint, no extra height.
// Kept free of other imports so the viewer pays nothing for it.
import { shallowRef } from 'vue';
import type { CommentsStore } from './commentsStore';

export const headerComments = shallowRef<CommentsStore | null>(null);

/** What the header's hint bar says; empty outside comment mode. */
export function commentModeHint(store: CommentsStore | null): string {
  if (!store) return '';
  if (store.state.moving) return 'Click the new spot for this pin · Esc to cancel';
  if (store.state.placing) return 'Click a point on the diagram to comment · Esc to cancel';
  return '';
}

/**
 * The short hint, for a header too narrow for the full sentence (Conf App
 * division decision on PR #1575, 2026-12-11). The full sentence stays the
 * announced text.
 */
export function commentModeHintShort(store: CommentsStore | null): string {
  if (!store) return '';
  if (store.state.moving) return 'Click the new spot · Esc';
  if (store.state.placing) return 'Click to comment · Esc';
  return '';
}

export type CommentHintForm = 'full' | 'short' | 'icon' | 'mark' | 'none';

/** Width of the narrowest form: 16px icon, 4px gap, "Esc". */
export const HINT_ICON_WIDTH = (measure: (text: string) => number) => 16 + 4 + measure('Esc');

/** Width of the icon alone ('mark'). */
export const HINT_MARK_WIDTH = 16;

/**
 * The widest hint form that fits `space` px, never clipped: the sentence, the
 * short form, the icon and "Esc", the icon alone, or nothing below 16 px.
 */
export function pickCommentHintForm(space: number, full: string, short: string, measure: (text: string) => number): CommentHintForm {
  if (measure(full) <= space) return 'full';
  if (measure(short) <= space) return 'short';
  if (HINT_ICON_WIDTH(measure) <= space) return 'icon';
  if (HINT_MARK_WIDTH <= space) return 'mark';
  return 'none';
}
