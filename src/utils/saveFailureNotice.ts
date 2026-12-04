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
// - "the page is not changed" and the Restore path were verified on staging
//   for new/edit x code/graph (PR evidence) before this copy shipped.
// - It never tells the user to publish the page (drafts are supported).
// - No "Try again" button: the editor already retried; Publish stays the
//   manual retry (Header.vue keeps one save in flight at a time).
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
  /** How many automatic retries ran (AUTO_RETRY_DELAYS_MS.length). */
  attempts: number;
}

export function transientSaveFailureCopy(input: TransientSaveFailureCopyInput): TransientSaveFailureCopy {
  const headline = 'Not saved to this page yet.';
  const body = `We tried ${input.attempts} times, but Confluence did not confirm your access to this page. `
    + 'Click Publish to try again in a minute, or close this editor: the page is not changed.';
  let note: string;
  if (input.draftKept) {
    note = input.isNew
      ? 'Your diagram is kept in this browser only, for this page. Next time you add a diagram on this page, choose Restore.'
      : 'Your changes are kept in this browser only. Next time you open this diagram, choose Restore.';
  } else {
    note = input.kind === 'graph'
      ? 'Download the diagram before you close this editor.'
      : 'Copy your code before you close this editor.';
  }
  return { headline, body, note };
}

export interface NoticeAction {
  label: string;
  doneLabel: string;
  failedLabel: string;
  /** Resolves true when the action succeeded. */
  run: () => boolean | Promise<boolean>;
}

export interface TransientSaveFailureNoticeOptions extends TransientSaveFailureCopyInput {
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

function makeButton(label: string, primary: boolean): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.style.background = 'transparent';
  button.style.border = 'none';
  button.style.padding = '0';
  button.style.cursor = 'pointer';
  button.style.fontSize = '14px';
  button.style.fontWeight = primary ? '600' : '400';
  button.style.color = primary ? '#fff' : '#E5E8ED';
  button.style.textDecoration = 'underline';
  return button;
}

export function showTransientSaveFailureNotice(options: TransientSaveFailureNoticeOptions): HTMLElement {
  if (!current || !current.isConnected) {
    current = document.createElement('div');
    current.setAttribute('data-testid', 'save-failure-notice');
    current.setAttribute('role', 'alert');
    const s = current.style;
    s.position = 'fixed';
    s.top = '20px';
    s.left = '50%';
    s.transform = 'translateX(-50%)';
    s.maxWidth = '560px';
    s.width = 'calc(100% - 32px)';
    s.boxSizing = 'border-box';
    s.padding = '14px 20px';
    s.borderRadius = '5px';
    s.color = '#fff';
    s.fontSize = '14px';
    s.lineHeight = '20px';
    s.zIndex = '9999';
    s.backgroundColor = 'rgba(0, 0, 0, 0.9)';
    document.body.appendChild(current);
  }
  const root = current;
  root.replaceChildren();

  const copy = transientSaveFailureCopy(options);
  const headline = document.createElement('div');
  headline.textContent = copy.headline;
  headline.style.fontWeight = '600';
  headline.style.marginBottom = '6px';
  const body = document.createElement('div');
  body.textContent = copy.body;
  body.style.color = '#E5E8ED';
  const note = document.createElement('div');
  note.textContent = copy.note;
  note.style.color = '#E5E8ED';
  note.style.marginTop = '6px';
  root.append(headline, body, note);

  const actions = document.createElement('div');
  actions.style.display = 'flex';
  actions.style.gap = '20px';
  actions.style.marginTop = '12px';

  if (options.action) {
    const action = options.action;
    const button = makeButton(action.label, true);
    button.addEventListener('click', async () => {
      let ok = false;
      try { ok = await action.run(); } catch { ok = false; }
      button.textContent = ok ? action.doneLabel : action.failedLabel;
    });
    actions.append(button);
  }

  const dismiss = makeButton('Dismiss', !options.action);
  dismiss.addEventListener('click', () => dismissTransientSaveFailureNotice());
  actions.append(dismiss);

  root.append(actions);
  return root;
}
