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
