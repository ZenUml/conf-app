// Sticky notice for a save Confluence refused with the transient-access shape
// (bare "Not Found" + host page unreachable) after the automatic retries in
// model/saveFailureDiagnosis.ts gave up. Final copy and layout: Conf App
// Figma, frame 03.07 (node 803-349), B — owner direction 2026-12-05.
//
// Rules the code holds:
// - It stays until the user acts (no timer).
// - One notice at a time: raising it again replaces the content in place.
// - "kept as a draft" appears only when the caller proved the draft write
//   (draftStore.flushDraftForSaveFailure).
// - The Restore line was verified on staging for new/edit x code/graph
//   (PR evidence) before this copy shipped.
// - It never tells the user to publish the page (drafts are supported).
// - No "Try again" button: the editor already retried; Publish stays the
//   manual retry (Header.vue keeps one save in flight at a time).
// - Save draft and close is the way out: it writes the draft, verifies it,
//   then closes the editor (view.close); if the write fails it stays open.
// - Copy code only where the source can be pasted back (text editors);
//   the graph editor offers Download .drawio (File > Import from > Device
//   brings it back).

export interface TransientSaveFailureCopy {
  headline: string;
  body: string;
  note: string;
}

export interface TransientSaveFailureCopyInput {
  /** The draft write was proven (draftStore.flushDraftForSaveFailure). */
  draftKept: boolean;
  /** A new diagram (first save) rather than an edit of a saved one. */
  isNew: boolean;
  /** What the user can take away when no draft was kept. */
  kind: 'code' | 'graph';
}

// Owner copy, 2026-12-05. Order = the user's three questions: what happened,
// is my work safe, what do I do.
export function transientSaveFailureCopy(input: TransientSaveFailureCopyInput): TransientSaveFailureCopy {
  const headline = "Couldn't save to this page";
  const TEMPORARY = 'Confluence is not accepting saves to this page right now. This is usually temporary.';
  if (input.isNew) {
    // Option D: the diagram can stay on the page as a flagged macro. One
    // generic line for every cause (owner 2026-12-05).
    const body = 'Confluence did not save this diagram.';
    const note = input.draftKept
      ? 'Choose "Keep on page" to leave the diagram on this page, saved only in this browser. Other people see a placeholder until you open it and publish again.'
      : notKeptNote(input.kind);
    return { headline, body, note };
  }
  const body = TEMPORARY;
  let note: string;
  if (input.draftKept) {
    // A new diagram's draft is keyed per page AND per editor kind
    // (draftStore.newDraftScope: new:diagram:page:<id> for every code type,
    // new:graph:page:<id> for draw.io), so the line names the kind whose
    // editor will offer it back. One slot per kind per page.
    const kindName = input.kind === 'graph' ? 'a Draw.io diagram' : 'a Mermaid, PlantUML or ZenUML diagram';
    note = input.isNew
      ? `Your diagram is not lost. Choose "Save draft and close", then come back later and add ${kindName} on this page. We will offer to restore it.`
      : 'Your changes are not lost. Choose "Save draft and close", then come back later and open this diagram. We will offer to restore them.';
  } else {
    note = notKeptNote(input.kind);
  }
  return { headline, body, note };
}

function notKeptNote(kind: 'code' | 'graph'): string {
  return kind === 'graph'
    ? 'This browser could not keep a draft. Download the diagram before you close this editor.'
    : 'This browser could not keep a draft. Copy your code before you close this editor.';
}

export const KEEP_ON_PAGE_TOOLTIP =
  'Saved in this browser only, not in Confluence. Only this browser can finish publishing it.';

/** "Keep on page" for a new diagram (option D), "Save draft and close" for an edit. */
export function primaryActionLabel(isNew: boolean): string {
  return isNew ? 'Keep on page' : 'Save draft and close';
}

export const SAVE_DRAFT_AND_CLOSE_TOOLTIP =
  'Saved in this browser only, not in Confluence. You can restore it only from this browser.';

export interface NoticeAction {
  label: string;
  doneLabel: string;
  failedLabel: string;
  /** Resolves true when the action succeeded. */
  run: () => boolean | Promise<boolean>;
}

export interface TransientSaveFailureNoticeOptions extends TransientSaveFailureCopyInput {
  /**
   * Save draft and close: write the draft synchronously, verify it, and close
   * the editor. Returns false (and must not close) when the write failed;
   * the notice then says the draft could not be kept.
   */
  saveDraftAndClose: () => boolean | Promise<boolean>;
  /** Copy code (text editors) or Download .drawio (graph editor). */
  action?: NoticeAction;
}

/** Copy code for the text editors. */
export function copyCodeAction(getCode: () => string | undefined): NoticeAction {
  return { label: 'Copy code', doneLabel: 'Copied', failedLabel: 'Copy failed', run: () => copyToClipboard(getCode() ?? '') };
}

let current: HTMLElement | null = null;

export function isTransientSaveFailureNoticeShowing(): boolean {
  return Boolean(current && current.isConnected);
}

export function dismissTransientSaveFailureNotice(): void {
  if (current?.parentNode) current.parentNode.removeChild(current);
  current = null;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the selection fallback
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

// Atlassian Design System tokens, the same token set LicenseNoticeStrip.vue
// uses (warning section message). Fallbacks are the ADS light values from the
// Conf App Figma variables ("ADS · Color (light)", "ADS · Shape", "ADS ·
// Space"); the Forge iframe uses them when the host does not inject tokens.
const NOTICE_CSS = `
.sfn {
  position: fixed; top: 52px; left: 50%; transform: translateX(-50%);
  z-index: 9999; box-sizing: border-box; width: calc(100% - 32px); max-width: 560px;
  padding: 12px; border-radius: 6px;
  background: var(--ds-background-warning, #FFF5DB);
  border: 1px solid var(--ds-border-warning, #E06C00);
  color: var(--ds-text, #292A2E);
  font-size: 14px; line-height: 20px;
}
.sfn-title { margin: 0; font-weight: 600; }
.sfn-body, .sfn-note { margin: 4px 0 0; font-size: 12px; line-height: 18px; color: var(--ds-text-subtle, #505258); }
.sfn-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.sfn-btn {
  display: inline-flex; align-items: center; height: 32px; padding: 0 12px;
  border: 0; border-radius: 4px; font: inherit; font-weight: 500; cursor: pointer;
  background: var(--ds-background-neutral, #0515240F); color: var(--ds-text, #292A2E);
}
.sfn-btn:hover { background: var(--ds-background-neutral-hovered, #0B120E24); }
.sfn-btn--primary { background: var(--ds-background-brand-bold, #1868DB); color: var(--ds-text-inverse, #FFFFFF); }
.sfn-btn--primary:hover { background: var(--ds-background-brand-bold-hovered, #1558BC); }
.sfn-btn--subtle { background: transparent; color: var(--ds-text-subtle, #505258); }
.sfn-btn--subtle:hover { background: var(--ds-background-neutral-subtle-hovered, #0515240F); }
.sfn-btn:focus-visible { outline: 2px solid var(--ds-border-focused, #4688EC); outline-offset: 2px; }
.sfn-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
`;

function ensureStyles(): void {
  if (document.head.querySelector('style[data-save-failure-notice]')) return;
  const style = document.createElement('style');
  style.setAttribute('data-save-failure-notice', '');
  style.textContent = NOTICE_CSS;
  document.head.appendChild(style);
}

function makeButton(label: string, variant: 'primary' | 'default' | 'subtle'): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.className = variant === 'default' ? 'sfn-btn' : `sfn-btn sfn-btn--${variant}`;
  return button;
}

export function showTransientSaveFailureNotice(options: TransientSaveFailureNoticeOptions): HTMLElement {
  ensureStyles();
  if (!current || !current.isConnected) {
    current = document.createElement('div');
    current.setAttribute('data-testid', 'save-failure-notice');
    current.setAttribute('role', 'alert');
    current.className = 'sfn';
    document.body.appendChild(current);
  }
  const root = current;
  root.replaceChildren();

  const copy = transientSaveFailureCopy(options);
  const headline = document.createElement('p');
  headline.className = 'sfn-title';
  headline.textContent = copy.headline;
  const body = document.createElement('p');
  body.className = 'sfn-body';
  body.textContent = copy.body;
  const note = document.createElement('p');
  note.className = 'sfn-note';
  note.setAttribute('data-testid', 'save-failure-notice-note');
  note.textContent = copy.note;
  root.append(headline, body, note);

  const actions = document.createElement('div');
  actions.className = 'sfn-actions';

  const tooltip = document.createElement('span');
  tooltip.id = 'save-failure-notice-tooltip';
  tooltip.className = 'sfn-sr';
  tooltip.textContent = options.isNew ? KEEP_ON_PAGE_TOOLTIP : SAVE_DRAFT_AND_CLOSE_TOOLTIP;
  // Offered only while a draft can be kept: the write at failure time
  // succeeded. A failed click switches the notice to the not-kept state.
  if (options.draftKept) {
    const saveAndClose = makeButton(primaryActionLabel(options.isNew), 'primary');
    saveAndClose.title = options.isNew ? KEEP_ON_PAGE_TOOLTIP : SAVE_DRAFT_AND_CLOSE_TOOLTIP;
    saveAndClose.setAttribute('aria-describedby', 'save-failure-notice-tooltip');
    saveAndClose.addEventListener('click', async () => {
      let kept = false;
      try { kept = await options.saveDraftAndClose(); } catch { kept = false; }
      if (!kept) {
        note.textContent = transientSaveFailureCopy({ ...options, draftKept: false }).note;
        saveAndClose.remove();
        tooltip.remove();
      }
    });
    actions.append(saveAndClose);
  }

  if (options.action) {
    const action = options.action;
    const button = makeButton(action.label, options.draftKept ? 'default' : 'primary');
    button.addEventListener('click', async () => {
      let ok = false;
      try { ok = await action.run(); } catch { ok = false; }
      button.textContent = ok ? action.doneLabel : action.failedLabel;
    });
    actions.append(button);
  }

  const dismiss = makeButton('Keep editing', 'subtle');
  dismiss.addEventListener('click', () => dismissTransientSaveFailureNotice());
  actions.append(dismiss);

  root.append(actions);
  if (options.draftKept) root.append(tooltip);
  return root;
}
