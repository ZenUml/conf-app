// ADR-0013 release 3 — the editor notice for the rare save failures.
//
// Owner decision 2026-12-06: the four states of Figma 03.09
// (https://www.figma.com/design/xyLOTL0IvXNszqFCKCdAp0/Conf-App?node-id=823-1181),
// not one generic line. Three of them are this notice (ADS warning section
// message, over the editor, below its header):
//   R1  refused at Publish            ('refused')
//   P3a Publish failed, no local copy ('local-copy-failed')
//   P3b typing draft not kept         ('draft-write-failed')
// The fourth state, Conflict, is the restore banner (restoreDraftBanner.ts)
// and the conflict tooltip (model/sync/syncStatus.ts).
//
// Release 3 only: callers reach it only with local-first-sync-enabled ON.
// The notice stays until the author acts; a timed toast can vanish before it
// is read, and P3 is the one case allowed to interrupt (ADR-0013 §3).
//
// "Copy code" exists only in the code editors (the Graph editor has no code
// pane), "Send feedback" only where the feedback host is installed.
import EventBus from '@/EventBus';
import { writeClipboard } from '@/utils/clipboard';

export type SaveFailureNoticeKind = 'refused' | 'local-copy-failed' | 'draft-write-failed';
type NoticeKind = SaveFailureNoticeKind | 'load-failed';

export interface SaveFailureNoticeHandlers {
  /** Publish the current editor content again. */
  publish: () => void;
  /** Returns the current code; omit where there is no code pane. */
  copyCode?: () => string;
}

type ActionId = 'publish' | 'copy' | 'feedback' | 'close' | 'close-editor' | 'retry';
type Appearance = 'primary' | 'default' | 'subtle';

interface NoticeCopy {
  title: string;
  body: string;
  line: string;
  actions: Array<{ id: ActionId; label: string }>;
}

export const SAVE_FAILURE_NOTICE_COPY: Record<NoticeKind, NoticeCopy> = {
  // Owner decision 2026-12-10, Figma 01.05 (node 854-1190): the editor opened
  // an existing macro whose saved diagram could not be loaded. One message for
  // every cause; the cause goes to telemetry only.
  'load-failed': {
    title: "Couldn't open the saved diagram",
    body: 'This diagram was saved before, but it could not be loaded now.',
    line: 'Publish is turned off, so the saved diagram is not replaced with an empty one. The page keeps the diagram it has. Close the editor and try again later. If the diagram was deleted, remove this macro from the page and insert a new one.',
    actions: [
      { id: 'close-editor', label: 'Close editor' },
      { id: 'retry', label: 'Try again' },
    ],
  },
  refused: {
    title: "Confluence didn't accept this version",
    body: "It isn't saved to Confluence. Your changes are kept in this browser, and this editor stays open.",
    line: 'Publishing the same version again will not help. Change the diagram and publish, or copy your code and send us feedback so we can see what Confluence refused.',
    actions: [
      { id: 'copy', label: 'Copy code' },
      { id: 'feedback', label: 'Send feedback' },
      { id: 'close', label: 'Keep editing' },
    ],
  },
  'local-copy-failed': {
    title: 'Not saved anywhere yet',
    body: "Your changes didn't reach Confluence, and this browser can't keep a copy (its storage is full or blocked).",
    line: "Keep this editor open and publish again, or copy your code so you don't lose it. Closing the editor now loses your changes.",
    actions: [
      { id: 'publish', label: 'Publish again' },
      { id: 'copy', label: 'Copy code' },
      { id: 'close', label: 'Keep editing' },
    ],
  },
  'draft-write-failed': {
    title: "This browser isn't keeping a backup",
    body: 'Its storage is full or blocked, so your changes exist only in this editor until you publish.',
    line: 'Publish to save them to Confluence. If you close the editor first, your changes are lost.',
    actions: [
      { id: 'publish', label: 'Publish' },
      { id: 'copy', label: 'Copy code' },
      { id: 'close', label: 'Dismiss' },
    ],
  },
};

const FEEDBACK_HOST_ID = 'zenuml-feedback-host';

// ADS warning section message (Figma 03.07 / 03.09): tokens resolved to hex
// because the notice mounts outside any themed root.
const COLORS = {
  background: '#FFF5DB',
  border: '#E06C00',
  title: '#292A2E',
  text: '#505258',
  primaryBg: '#1868DB',
  primaryText: '#FFFFFF',
  defaultBg: '#0B120E0F',
  defaultText: '#292A2E',
};

const BUTTON_STYLE: Record<Appearance, string> = {
  primary: `background:${COLORS.primaryBg};color:${COLORS.primaryText};border:none`,
  default: `background:${COLORS.defaultBg};color:${COLORS.defaultText};border:none`,
  subtle: `background:transparent;color:${COLORS.defaultText};border:none`,
};

let currentRoot: HTMLElement | null = null;
// Figma 01.05: while the load-failed warning is up, the page behind it (the
// editor and anything mounted beside it) is inert (review F6: nothing typed
// there can be kept), and the warning's first action holds keyboard focus
// (review F5).
let inertBehind: Element[] = [];

// DrawIO focuses its own iframe once it loads, even inside an inert subtree;
// the parent window then blurs. Focus goes back to the warning's first action.
// The window must be focused first or keys keep going to the frame, and
// Chrome ignores window.focus() inside the blur handler, so it runs a task
// later.
function reclaimFocus(): void {
  setTimeout(() => {
    if (!document.activeElement?.closest('[inert]')) return;
    window.focus();
    currentRoot?.querySelector('button')?.focus();
  });
}

export function dismissSaveFailureNotice(): void {
  if (currentRoot?.parentNode) currentRoot.parentNode.removeChild(currentRoot);
  currentRoot = null;
  for (const el of inertBehind) el.removeAttribute('inert');
  inertBehind = [];
  window.removeEventListener('blur', reclaimFocus);
}

function appearanceOf(index: number, isSubtle: boolean): Appearance {
  if (isSubtle) return 'subtle';
  return index === 0 ? 'primary' : 'default';
}

export interface LoadFailedNoticeHandlers {
  /** Close the editor without saving. */
  closeEditor: () => void;
  /** Load the editor again. */
  retry: () => void;
}

export function showSaveFailureNotice(kind: SaveFailureNoticeKind, handlers: SaveFailureNoticeHandlers): void {
  render(kind, handlers);
}

/** Figma 01.05: the saved diagram could not be loaded; Publish is off. */
export function showLoadFailedNotice(handlers: LoadFailedNoticeHandlers): void {
  render('load-failed', handlers);
}

function render(kind: NoticeKind, handlers: Partial<SaveFailureNoticeHandlers & LoadFailedNoticeHandlers>): void {
  dismissSaveFailureNotice();
  const copy = SAVE_FAILURE_NOTICE_COPY[kind];

  const root = document.createElement('div');
  root.setAttribute('role', 'alert');
  root.setAttribute('data-zenuml-save-failure-notice', '');
  root.setAttribute('data-kind', kind);
  root.style.cssText = [
    'position:fixed', 'top:52px', 'left:50%', 'transform:translateX(-50%)', 'z-index:2147483647',
    'width:calc(100% - 32px)', 'max-width:560px', 'box-sizing:border-box',
    'display:flex', 'flex-direction:column', 'gap:6px', 'padding:12px 16px',
    `background:${COLORS.background}`, `border:1px solid ${COLORS.border}`, 'border-radius:6px',
    `color:${COLORS.text}`, 'font-size:12px', 'line-height:16px',
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
    'box-shadow:0 2px 4px rgba(0,0,0,.08)',
  ].join(';');

  const text = (part: string, value: string, style: string) => {
    const el = document.createElement('div');
    el.setAttribute('data-part', part);
    el.textContent = value;
    el.style.cssText = style;
    root.appendChild(el);
  };
  text('title', copy.title, `font-size:14px;line-height:20px;font-weight:600;color:${COLORS.title}`);
  text('body', copy.body, '');
  text('line', copy.line, '');

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;margin-top:6px;flex-wrap:wrap';
  root.appendChild(actions);

  const feedbackAvailable = !!document.getElementById(FEEDBACK_HOST_ID);
  const visible = copy.actions.filter((a) => {
    if (a.id === 'copy') return !!handlers.copyCode;
    if (a.id === 'feedback') return feedbackAvailable;
    return true;
  });

  visible.forEach((action, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = action.label;
    btn.setAttribute('data-action', action.id);
    btn.style.cssText = `${BUTTON_STYLE[appearanceOf(index, action.id === 'close' || action.id === 'retry')]};padding:6px 12px;border-radius:3px;cursor:pointer;font:inherit;font-size:14px;line-height:20px;font-weight:500`;
    btn.addEventListener('click', () => {
      switch (action.id) {
        case 'publish':
          dismissSaveFailureNotice();
          handlers.publish?.();
          break;
        case 'copy':
          void writeClipboard(handlers.copyCode?.() ?? '');
          break;
        case 'feedback':
          EventBus.$emit('open-feedback');
          break;
        case 'close':
          dismissSaveFailureNotice();
          break;
        case 'close-editor':
          handlers.closeEditor?.();
          break;
        case 'retry':
          handlers.retry?.();
          break;
      }
    });
    actions.appendChild(btn);
  });

  document.body.appendChild(root);
  currentRoot = root;
  if (kind === 'load-failed') {
    inertBehind = [...document.body.children].filter((el) => el !== root && !el.hasAttribute('inert'));
    for (const el of inertBehind) el.setAttribute('inert', '');
    root.querySelector('button')?.focus();
    window.addEventListener('blur', reclaimFocus);
  }
}
