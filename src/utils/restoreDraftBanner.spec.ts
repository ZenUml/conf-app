import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
}));

// draftStore pulls in @forge/bridge — mock the single function the banner uses.
vi.mock('@/apis/aiTitleFeatureFlag', async (orig) => ({ ...(await orig<typeof import('@/apis/aiTitleFeatureFlag')>()), isLocalFirstSyncEnabled: vi.fn(async () => false) }))
vi.mock('@/utils/draftStore', () => ({
  // ADR-0013 batch 1: age never deletes; identical drafts are discarded.
  decideDraftOnOpen: vi.fn((_d: any, i: any) => ({ action: i?.differs ? 'offer' : 'discard', conflict: false })),
  setDraftBaseVersion: vi.fn(),
  onDraftWriteFailed: vi.fn(),
  resetDraftWriteFailureNotice: vi.fn(),
  setLocalFirstDraftRules: vi.fn(),
  clearDraft: vi.fn(async () => {}),
}));

import EventBus from '@/EventBus';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { installRestoreDraftBanner } from './restoreDraftBanner';

installRestoreDraftBanner();

const FIVE_MIN = 5 * 60_000;

function emitDraftAvailable(scope = 'edit:12345') {
  EventBus.$emit('draft-available', {
    scope,
    draft: { code: 'A->B: hi', title: 'T', savedAt: Date.now() - FIVE_MIN },
  });
}

function banner(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-zenuml-draft-banner]');
  if (!el) throw new Error('banner not mounted');
  return el;
}

function buttonByText(text: string): HTMLButtonElement {
  const btn = [...banner().querySelectorAll('button')].find(b => b.textContent === text);
  if (!btn) throw new Error(`button "${text}" not found`);
  return btn;
}

const baseProps = {
  feature_area: 'system',
  surface: 'editor',
  draft_scope_kind: 'edit',
  draft_age_ms: expect.any(Number),
};

beforeEach(() => {
  vi.mocked(trackAnalyticsEvent).mockClear();
  document.querySelectorAll('[data-zenuml-draft-banner]').forEach(el => el.remove());
});

describe('restoreDraftBanner analytics', () => {
  it('mounts as a bounded recovery card away from the editor header', () => {
    emitDraftAvailable();
    expect(banner().style.top).toBe('');
    expect(banner().style.bottom).toBe('16px');
    expect(banner().style.left).toBe('16px');
    expect(banner().style.maxWidth).toBe('560px');
  });

  it('fires draft_banner_shown when the banner mounts', () => {
    emitDraftAvailable();
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('draft_banner_shown', baseProps);
  });

  it('derives draft_scope_kind=new from a new:<type> scope', () => {
    emitDraftAvailable('new:mermaid');
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('draft_banner_shown', {
      ...baseProps,
      draft_scope_kind: 'new',
    });
  });

  it('fires draft_restored on Restore click', () => {
    emitDraftAvailable();
    buttonByText('Restore').click();
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('draft_restored', baseProps);
  });

  it('fires draft_discarded on Discard click', () => {
    emitDraftAvailable();
    buttonByText('Discard').click();
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('draft_discarded', baseProps);
  });

  it('labels the non-destructive dismissal as keeping the draft for later', () => {
    emitDraftAvailable();
    expect(banner().textContent).toContain('keep them for next time');
    buttonByText('Not now').click();
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('draft_banner_dismissed', baseProps);
    expect(document.querySelector('[data-zenuml-draft-banner]')).toBeNull();
  });

  it('replacing a visible banner tracks a second shown but no dismissed', () => {
    emitDraftAvailable();
    emitDraftAvailable('new:sequence');
    const names = vi.mocked(trackAnalyticsEvent).mock.calls.map(c => c[0]);
    expect(names).toEqual(['draft_banner_shown', 'draft_banner_shown']);
  });
});

describe('restoreDraftBanner visibility', () => {
  it('announces when it appears and when it goes away', () => {
    installRestoreDraftBanner();
    const seen: boolean[] = [];
    const listener = (visible: boolean) => seen.push(visible);
    EventBus.$on('draft-banner-visibility', listener);

    EventBus.$emit('draft-available', { scope: 'edit:1', draft: { code: 'x', title: 't', savedAt: Date.now() } });
    // An earlier test's banner may be replaced first (false, then true).
    expect(seen.at(-1)).toBe(true);

    seen.length = 0;
    (document.querySelector('[aria-label="Keep draft for later"]') as HTMLButtonElement).click();
    expect(seen).toEqual([false]);

    EventBus.$off('draft-banner-visibility', listener);
  });
});

// Review item 3: the banner honours the conflict mark (someone else published
// a newer version since the draft's base, or the draft predates release 3).
describe('restoreDraftBanner conflict', () => {
  const conflictBanner = () => document.querySelector<HTMLElement>('[data-zenuml-draft-banner]')!;
  const part = (name: string) => conflictBanner().querySelector(`[data-part="${name}"]`)?.textContent;
  const emitConflict = () => EventBus.$emit('draft-available', { scope: 'edit:1', draft: { code: 'x', title: '', savedAt: Date.now() - FIVE_MIN }, conflict: true });

  // Copy: Figma 03.09 C2 (owner decision 2026-12-06).
  it('shows the 03.09 conflict notice: title, body, restore line', () => {
    emitConflict();
    expect(conflictBanner().getAttribute('data-conflict')).toBe('true');
    expect(part('title')).toBe('A newer version was published');
    expect(part('body')).toBe('Someone published this diagram after your changes from 5 mins ago. Your changes are kept in this browser.');
    expect(part('line')).toBe('"Use my changes" puts them in the editor; Publish then replaces the newer version. "Keep published" deletes your changes from this browser.');
    expect([...conflictBanner().querySelectorAll('button')].map(b => b.textContent)).toEqual(['Use my changes', 'Keep published', 'Not now']);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('draft_banner_shown', expect.objectContaining({ is_conflict: true }));
  });

  it('Use my changes restores, Keep published discards, as Restore and Discard did', async () => {
    const restored = vi.fn();
    const discarded = vi.fn();
    EventBus.$on('draft-restore', restored);
    EventBus.$on('draft-discard', discarded);
    emitConflict();
    buttonByText('Use my changes').click();
    expect(restored).toHaveBeenCalledTimes(1);
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('draft_restored', expect.objectContaining({ is_conflict: true }));
    emitConflict();
    buttonByText('Keep published').click();
    await vi.waitFor(() => expect(discarded).toHaveBeenCalledTimes(1));
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('draft_discarded', expect.objectContaining({ is_conflict: true }));
    EventBus.$off('draft-restore', restored);
    EventBus.$off('draft-discard', discarded);
  });

  it('keeps the plain release-2 copy and buttons for an ordinary draft', () => {
    EventBus.$emit('draft-available', { scope: 'edit:1', draft: { code: 'x', title: '', savedAt: Date.now() } });
    expect(conflictBanner().textContent).toContain('Unsaved changes from');
    expect([...conflictBanner().querySelectorAll('button')].map(b => b.textContent)).toEqual(['Restore', 'Discard', 'Not now']);
    expect(conflictBanner().getAttribute('data-conflict')).toBeNull();
  });
});
