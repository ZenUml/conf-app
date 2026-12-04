// Viewer for a flagged (option D) macro: one whose new diagram could not be
// saved to Confluence and was kept on the page with its content only in the
// author's browser (see model/pendingDiagram.ts). Same for every editor kind.
//
// Exactly two states (owner 2026-12-05):
// - Draft in this browser: the caller renders the diagram from the draft and
//   this module shows one line and "Open and publish" above it. The button
//   opens the page editor, because the viewer's own edit dialog cannot write a
//   new content id into the macro (not a submittable Forge surface).
// - Everything else: one facts-only placeholder, same for everyone, no
//   action. The author's name comes from GET /wiki/rest/api/user, the call the
//   attribution footer already makes; it never blocks rendering and a failed
//   lookup simply leaves the name out.
//
// Copy and layout: Conf App Figma, frame 03.07 (803-349), F and G. Styled with
// the same ADS tokens as utils/saveFailureNotice.ts.

import { readPendingMacro } from '@/model/pendingDiagram';
import { primeCloudId, readDraftSync } from '@/utils/draftStore';
import { forgeRequest } from '@/utils/requestUtil';

// Owner 2026-12-05: exactly two states, one copy each.
export const PENDING_AUTHOR_LINE = "Saved only in this browser. Others can't see it yet.";

export interface PlaceholderCopyInput {
  addedAt?: string;
  authorName: string | null;
}

function formatDate(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString();
}

export function pendingPlaceholderCopy(input: PlaceholderCopyInput): { title: string; body: string } {
  const title = 'Diagram not saved yet';
  const date = formatDate(input.addedAt);
  const on = date ? ` on ${date}` : '';
  if (input.authorName) {
    return { title, body: `Added by ${input.authorName}${on}. Its content was kept only in the browser where it was added.` };
  }
  return { title, body: `${date ? `Added on ${date}` : 'Added'}. Its content was kept only in the browser where it was added.` };
}

const CSS = `
.pdv { box-sizing: border-box; margin: 0; padding: 12px; border-radius: 6px;
  background: var(--ds-background-warning, #FFF5DB); border: 1px solid var(--ds-border-warning, #E06C00);
  color: var(--ds-text, #292A2E); font-size: 14px; line-height: 20px; }
.pdv-title { margin: 0; font-weight: 600; }
.pdv-body { margin: 4px 0 0; font-size: 12px; line-height: 18px; color: var(--ds-text-subtle, #505258); }
.pdv-btn { margin-top: 8px; height: 32px; padding: 0 12px; border: 0; border-radius: 4px; font: inherit; font-weight: 500;
  cursor: pointer; background: var(--ds-background-brand-bold, #1868DB); color: var(--ds-text-inverse, #FFFFFF); }
.pdv-btn:hover { background: var(--ds-background-brand-bold-hovered, #1558BC); }
.pdv-btn:focus-visible { outline: 2px solid var(--ds-border-focused, #4688EC); outline-offset: 2px; }
.pdv-strip { margin-bottom: 8px; }
`;

function ensureStyles(): void {
  if (document.head.querySelector('style[data-pending-diagram]')) return;
  const style = document.createElement('style');
  style.setAttribute('data-pending-diagram', '');
  style.textContent = CSS;
  document.head.appendChild(style);
}

function paragraph(className: string, text: string): HTMLParagraphElement {
  const p = document.createElement('p');
  p.className = className;
  p.textContent = text;
  return p;
}

function host(): HTMLElement {
  return document.getElementById('app') || document.body;
}

export interface PendingViewerOptions {
  /**
   * "Open and publish": opens the page editor, where opening the macro
   * restores the draft and Publish binds the new content id (the viewer's own
   * edit dialog cannot write the id into the macro).
   */
  onEditPage?: () => void;
}

export type PendingViewerResult = { handled: true } | { draft: any } | null;

/**
 * For a flagged macro, show the right state and tell the caller what to do:
 * `null` = not flagged (render as usual); `{handled:true}` = placeholder
 * mounted, render nothing else; `{draft}` = render the diagram from this
 * draft (the strip is already mounted above it).
 */
export async function mountPendingViewerIfFlagged(
  context: any,
  draftScope: string,
  options: PendingViewerOptions = {},
): Promise<PendingViewerResult> {
  const pending = readPendingMacro(context?.extension?.config);
  if (!pending) return null;
  ensureStyles();
  await primeCloudId();
  const draft = readDraftSync(draftScope);

  if (draft) {
    const strip = document.createElement('div');
    strip.className = 'pdv pdv-strip';
    strip.setAttribute('data-testid', 'pending-diagram-strip');
    strip.setAttribute('role', 'status');
    strip.append(paragraph('pdv-title', PENDING_AUTHOR_LINE));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pdv-btn';
    button.textContent = 'Open and publish';
    button.addEventListener('click', () => options.onEditPage?.());
    strip.append(button);
    host().prepend(strip);
    return { draft };
  }

  const card = document.createElement('div');
  card.className = 'pdv';
  card.setAttribute('data-testid', 'pending-diagram');
  card.setAttribute('role', 'status');
  const title = paragraph('pdv-title', '');
  const body = paragraph('pdv-body', '');
  const render = (authorName: string | null) => {
    const copy = pendingPlaceholderCopy({ addedAt: pending.addedAt, authorName });
    title.textContent = copy.title;
    body.textContent = copy.body;
  };
  render(null);
  card.append(title, body);
  host().replaceChildren(card);

  if (pending.addedBy) {
    void forgeRequest(`/wiki/rest/api/user?accountId=${encodeURIComponent(pending.addedBy)}`)
      .then((user: any) => { if (user?.displayName) render(String(user.displayName)); })
      .catch(() => { /* name stays unknown */ });
  }
  return { handled: true };
}
