// Panel F: when a card has no room inside the macro (or the macro is narrower
// than 640 px for the list), the thread, the composer or the list opens in a
// Forge modal. The modal shows a picture of the diagram as the reader sees it,
// with the pins, on the left, and the thread on the right.
//
// The picture comes from the macro over a BroadcastChannel (same origin), as
// Report a bug does: a Forge modal context is no place for a megabyte image.
import { openModal } from '@/model/globals/forgeGlobal';
import { captureFeedbackElement } from '@/features/feedback/feedbackCapture';
import type { CommentsSetup, Located } from './commentsStore';
import type { PinPosition } from '@/features/diagramLink/linkReveal';
import { DIAGRAM_COMMENTS_MACRO_MODE } from './constants';
import { boxOf, drawingBox, type Box, type DiagramSurface } from './pinGeometry';

export type ModalView =
  | { kind: 'thread'; threadId: string }
  | { kind: 'compose'; pin: Pick<PinPosition, 'x' | 'y' | 'anchor'> | null }
  | { kind: 'list' };

/** What the macro hands the modal. */
export interface CommentsModalContext {
  setup: CommentsSetup;
  view: ModalView;
  token: string;
  /** Element pins as the macro found them, so the modal draws them where the macro does. */
  located?: Record<string, Located>;
}

/** The picture of the diagram window, and where the drawing sits in it (fractions of the picture). */
export interface DiagramSnapshot {
  dataUrl: string;
  width: number;
  height: number;
  /** The drawing's box inside the picture, as fractions 0..1 of the picture. */
  drawing: Box;
}

type Request = { kind: 'snapshot-request'; requestId: string };
type Response = { kind: 'snapshot-response'; requestId: string; snapshot?: DiagramSnapshot; error?: string };

const channelName = (token: string) => `zenuml-diagram-comments-${token}`;

export async function snapshotSurface({ clip, ...surface }: DiagramSurface): Promise<DiagramSnapshot> {
  const clipBox = boxOf(clip);
  // The same box the pins are stored against (draw.io: its shapes, N5).
  const contentBox = drawingBox({ clip, ...surface });
  const shot = await captureFeedbackElement(clip as HTMLElement);
  return {
    dataUrl: shot.dataUrl,
    width: clipBox.width,
    height: clipBox.height,
    drawing: {
      left: (contentBox.left - clipBox.left) / clipBox.width,
      top: (contentBox.top - clipBox.top) / clipBox.height,
      width: contentBox.width / clipBox.width,
      height: contentBox.height / clipBox.height,
    },
  };
}

export function serveSnapshot(token: string, take: () => Promise<DiagramSnapshot>): () => void {
  const channel = new BroadcastChannel(channelName(token));
  channel.onmessage = async ({ data }: MessageEvent<Request>) => {
    if (data?.kind !== 'snapshot-request') return;
    try {
      channel.postMessage({ kind: 'snapshot-response', requestId: data.requestId, snapshot: await take() } satisfies Response);
    } catch (error) {
      channel.postMessage({
        kind: 'snapshot-response',
        requestId: data.requestId,
        error: error instanceof Error ? error.message : 'SnapshotFailed',
      } satisfies Response);
    }
  };
  return () => channel.close();
}

export function requestSnapshot(token: string, timeoutMs = 8000): Promise<DiagramSnapshot> {
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel(channelName(token));
    const requestId = crypto.randomUUID();
    const timer = window.setTimeout(() => {
      channel.close();
      reject(new Error('SnapshotUnavailable'));
    }, timeoutMs);
    channel.onmessage = ({ data }: MessageEvent<Response>) => {
      if (data?.kind !== 'snapshot-response' || data.requestId !== requestId) return;
      window.clearTimeout(timer);
      channel.close();
      if (data.snapshot) resolve(data.snapshot);
      else reject(new Error(data.error || 'SnapshotFailed'));
    };
    channel.postMessage({ kind: 'snapshot-request', requestId } satisfies Request);
  });
}

/** Open the comments modal; `onClose` runs when it closes (the macro reloads its comments). */
export async function openCommentsModal(
  setup: CommentsSetup,
  view: ModalView,
  snapshot: (() => Promise<DiagramSnapshot>) | null,
  onClose: () => void,
  open: typeof openModal = openModal,
  located: Record<string, Located> = {},
): Promise<void> {
  const token = crypto.randomUUID();
  const stop = snapshot && typeof BroadcastChannel !== 'undefined' ? serveSnapshot(token, snapshot) : () => {};
  const context: CommentsModalContext = { setup: JSON.parse(JSON.stringify(setup)), view, token, located: JSON.parse(JSON.stringify(located)) };
  await open({
    resource: 'main',
    size: 'large',
    context: { macroMode: DIAGRAM_COMMENTS_MACRO_MODE, comments: context },
    onClose: () => {
      stop();
      onClose();
    },
  });
}
