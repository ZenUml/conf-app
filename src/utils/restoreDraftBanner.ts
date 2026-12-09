// Self-mounting "Restore unsaved changes" banner.
//
// The four editors (sequence/openapi/graph/embed) each mount their own root —
// there's no shared parent component that renders for every editor. Rather
// than asking each editor to render a banner component, this module injects a
// singleton recovery card into document.body when EventBus fires 'draft-available',
// and removes it when the user clicks Restore/Discard/Dismiss.
//
// The banner emits 'draft-restore' or 'draft-discard' on the same EventBus.
// On Restore, each editor's mount logic listens for the matching scope and
// dispatches the state update. On Discard, the banner clears the draft itself;
// 'draft-discard' is heard only by restoreOffer.ts, which then clears a kept
// local copy of a failed Publish (ADR-0013).
//
// It also emits 'draft-banner-visibility' (true/false), so a surface that docks
// in the same corner can keep out of its way (useEditorMcpPromo.ts).

import EventBus from '@/EventBus';
import { clearDraft, type Draft } from '@/utils/draftStore';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';

export interface DraftPayload {
  scope: string;
  draft: Draft;
  /** ADR-0013: a newer version was published after this draft's base. */
  conflict?: boolean;
}

// Scope is `edit:<custom-content-id>` or `new:<diagram-type>` (Header.vue /
// ForgeGraphEditor.vue / DocumentList.vue) — only the kind is sent, never the id.
function draftProps(payload: DraftPayload) {
  return {
    feature_area: 'system',
    surface: 'editor',
    draft_scope_kind: payload.scope.startsWith('edit:') ? 'edit' : 'new',
    draft_age_ms: Date.now() - payload.draft.savedAt,
    ...(payload.conflict ? { is_conflict: true } : {}),
  } as const;
}

let installed = false;
let currentRoot: HTMLElement | null = null;

function relativeTime(savedAt: number): string {
  const diff = Date.now() - savedAt;
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min${min === 1 ? '' : 's'} ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} hour${hr === 1 ? '' : 's'} ago`;
  const day = Math.floor(hr / 24);
  return `${day} day${day === 1 ? '' : 's'} ago`;
}

function dismiss() {
  if (!currentRoot) return;
  if (currentRoot.parentNode) {
    currentRoot.parentNode.removeChild(currentRoot);
  }
  currentRoot = null;
  EventBus.$emit('draft-banner-visibility', false);
}

function show(payload: DraftPayload) {
  // Replace any existing banner — only one should be visible at a time.
  dismiss();
  if (payload.conflict) {
    showConflict(payload);
    return;
  }

  const root = document.createElement('div');
  root.setAttribute('role', 'status');
  root.setAttribute('data-zenuml-draft-banner', '');
  root.style.cssText = [
    'position:fixed', 'bottom:16px', 'left:16px', 'z-index:2147483647',
    'width:calc(100% - 32px)', 'max-width:560px', 'box-sizing:border-box',
    'display:flex', 'align-items:center', 'gap:12px',
    'padding:8px 16px',
    'background:#fff8c5', 'border:1px solid #d4a72c', 'border-radius:8px',
    'color:#57460a', 'font-size:13px',
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
    'box-shadow:0 2px 4px rgba(0,0,0,.08)',
  ].join(';');

  const text = document.createElement('span');
  text.style.flex = '1';
  text.style.minWidth = '0';
  text.textContent = `Unsaved changes from ${relativeTime(payload.draft.savedAt)}. Choose Not now to keep them for next time.`;
  root.appendChild(text);

  const btnBase = 'background:#fff;border:1px solid #d4a72c;color:#57460a;padding:4px 12px;border-radius:4px;cursor:pointer;font:inherit;font-size:12px;font-weight:500';

  const restoreBtn = document.createElement('button');
  restoreBtn.type = 'button';
  restoreBtn.textContent = 'Restore';
  restoreBtn.style.cssText = btnBase + ';background:#57460a;color:#fff8c5;border-color:#57460a';
  restoreBtn.addEventListener('click', () => {
    trackAnalyticsEvent('draft_restored', draftProps(payload));
    EventBus.$emit('draft-restore', payload);
    dismiss();
  });
  root.appendChild(restoreBtn);

  const discardBtn = document.createElement('button');
  discardBtn.type = 'button';
  discardBtn.textContent = 'Discard';
  discardBtn.style.cssText = btnBase;
  discardBtn.addEventListener('click', async () => {
    trackAnalyticsEvent('draft_discarded', draftProps(payload));
    // clearDraft self-guards (getCloudId + localStorage.removeItem both catch
    // internally) — it never rejects.
    await clearDraft(payload.scope);
    EventBus.$emit('draft-discard', payload);
    dismiss();
  });
  root.appendChild(discardBtn);

  const notNowBtn = document.createElement('button');
  notNowBtn.type = 'button';
  notNowBtn.setAttribute('aria-label', 'Keep draft for later');
  notNowBtn.textContent = 'Not now';
  notNowBtn.style.cssText = 'background:none;border:none;color:#57460a;cursor:pointer;font:inherit;font-size:12px;padding:4px 8px;white-space:nowrap';
  notNowBtn.addEventListener('click', () => {
    trackAnalyticsEvent('draft_banner_dismissed', draftProps(payload));
    dismiss();
  });
  root.appendChild(notNowBtn);

  document.body.appendChild(root);
  currentRoot = root;
  EventBus.$emit('draft-banner-visibility', true);
  trackAnalyticsEvent('draft_banner_shown', draftProps(payload));
}

// ADR-0013 release 3, Figma 03.09 C2 (owner decision 2026-12-06): a newer
// version was published since the draft's base (or the draft predates
// release 3). Same corner and the same events as the plain banner; the copy
// says what each choice does. Reached only with local-first-sync-enabled ON
// (the editors send `conflict` only then).
const CONFLICT_COLORS = {
  background: '#FFF5DB',
  border: '#E06C00',
  title: '#292A2E',
  text: '#505258',
};

function showConflict(payload: DraftPayload) {
  const root = document.createElement('div');
  root.setAttribute('role', 'status');
  root.setAttribute('data-zenuml-draft-banner', '');
  root.setAttribute('data-conflict', 'true');
  root.style.cssText = [
    'position:fixed', 'bottom:16px', 'left:16px', 'z-index:2147483647',
    'width:calc(100% - 32px)', 'max-width:560px', 'box-sizing:border-box',
    'display:flex', 'flex-direction:column', 'gap:6px', 'padding:12px 16px',
    `background:${CONFLICT_COLORS.background}`, `border:1px solid ${CONFLICT_COLORS.border}`, 'border-radius:6px',
    `color:${CONFLICT_COLORS.text}`, 'font-size:12px', 'line-height:16px',
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
    'box-shadow:0 2px 4px rgba(0,0,0,.08)',
  ].join(';');

  const text = (part: string, value: string, style = '') => {
    const el = document.createElement('div');
    el.setAttribute('data-part', part);
    el.textContent = value;
    el.style.cssText = style;
    root.appendChild(el);
  };
  text('title', 'A newer version was published', `font-size:14px;line-height:20px;font-weight:600;color:${CONFLICT_COLORS.title}`);
  text('body', `Someone published this diagram after your changes from ${relativeTime(payload.draft.savedAt)}. Your changes are kept in this browser.`);
  text('line', '"Use my changes" puts them in the editor; Publish then replaces the newer version. "Keep published" deletes your changes from this browser.');

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;margin-top:6px;flex-wrap:wrap';
  root.appendChild(actions);
  const button = (label: string, style: string, onClick: () => void) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = `${style};padding:6px 12px;border-radius:3px;cursor:pointer;font:inherit;font-size:14px;line-height:20px;font-weight:500`;
    btn.addEventListener('click', onClick);
    actions.appendChild(btn);
    return btn;
  };

  button('Use my changes', 'background:#1868DB;color:#FFFFFF;border:none', () => {
    trackAnalyticsEvent('draft_restored', draftProps(payload));
    EventBus.$emit('draft-restore', payload);
    dismiss();
  });
  button('Keep published', 'background:#0B120E0F;color:#292A2E;border:none', async () => {
    trackAnalyticsEvent('draft_discarded', draftProps(payload));
    await clearDraft(payload.scope);
    EventBus.$emit('draft-discard', payload);
    dismiss();
  });
  button('Not now', 'background:transparent;color:#292A2E;border:none', () => {
    trackAnalyticsEvent('draft_banner_dismissed', draftProps(payload));
    dismiss();
  }).setAttribute('aria-label', 'Keep draft for later');

  document.body.appendChild(root);
  currentRoot = root;
  EventBus.$emit('draft-banner-visibility', true);
  trackAnalyticsEvent('draft_banner_shown', draftProps(payload));
}

// Idempotent — call from each editor entry. The first call installs the
// EventBus listener; subsequent calls are no-ops.
export function installRestoreDraftBanner(): void {
  if (installed) return;
  installed = true;
  EventBus.$on('draft-available', (payload: DraftPayload) => {
    if (!payload?.draft || !payload?.scope) return;
    show(payload);
  });
}
