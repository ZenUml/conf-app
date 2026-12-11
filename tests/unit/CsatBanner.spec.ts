import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

// --- Mocks: isolate the banner from Forge, storage, and the suppression hook ---
const track = vi.fn();
const closeView = vi.fn();
const followup = {
  start: vi.fn(),
  answer: vi.fn(),
};
let pendingFresh = true;
let suppressed = false;

vi.mock('@forge/bridge', () => ({ view: { close: () => closeView() } }));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: (...a: any[]) => track(...a),
}));
vi.mock('@/utils/csat', () => ({
  isCsatPendingFresh: () => pendingFresh,
  clearCsatPending: vi.fn(),
}));
vi.mock('@/hooks/useCSATState', () => ({
  default: () => ({
    checkStateOfCSAT: vi.fn(async () => suppressed),
    markSuppressed: vi.fn(),
    clearSuppressed: vi.fn(),
  }),
}));

import CsatBanner from '@/components/CSAT/CsatBanner.vue';

const evt = (name: string) => track.mock.calls.find((c) => c[0] === name);

describe('CsatBanner analytics', () => {
  beforeEach(() => {
    track.mockClear();
    closeView.mockClear();
    pendingFresh = true;
    suppressed = false;
    followup.start.mockReset().mockResolvedValue('CSF-EXAMPLE');
    followup.answer.mockReset().mockResolvedValue(undefined);
  });

  it.each([
    [1, '', true],
    [2, '   ', true],
    [3, '', false],
    [4, '   ', false],
    [5, '', false],
    [5, 'It took several tries', true],
  ])('score %i with comment "%s" asks for email: %s', async (score, comment, expected) => {
    const banner = mount(CsatBanner, { props: { followup } });
    await flushPromises();
    await banner.get(`[aria-label^="${score} of 5"]`).trigger('click');
    await banner.get('input').setValue(comment);
    await banner.get('button.pb-link-brand').trigger('click');
    await flushPromises();

    expect(banner.find('[placeholder="Work email"]').exists()).toBe(expected);
    expect(banner.text().includes('This helps us improve')).toBe(!expected);
    expect(evt('csat_submitted')?.[1]).not.toHaveProperty('feedback_text');
    expect(followup.start).toHaveBeenCalledTimes(expected ? 1 : 0);
    banner.unmount();
  });

  it('keeps the initial prompt open and preserves the address on a failed save', async () => {
    followup.answer.mockRejectedValueOnce(new Error('D1 unavailable'));
    const banner = mount(CsatBanner, { props: { followup } });
    await flushPromises();
    await banner.get('[aria-label^="1 of 5"]').trigger('click');
    await banner.get('button.pb-link-brand').trigger('click');
    await flushPromises();
    const input = banner.get('[placeholder="Work email"]');

    await input.setValue('invalid');
    await banner.get('form').trigger('submit');
    expect(followup.answer).not.toHaveBeenCalled();
    expect(banner.get('[role="alert"]').text()).toBe('Enter a valid email address.');

    await input.setValue('name@example.com');
    await banner.get('form').trigger('submit');
    await flushPromises();
    expect(banner.get('[role="alert"]').text()).toBe('Could not save. Please try again.');
    expect((input.element as HTMLInputElement).value).toBe('name@example.com');
    expect(closeView).not.toHaveBeenCalled();

    await banner.get('form').trigger('submit');
    await flushPromises();
    expect(banner.get('[role="status"]').text()).toBe("Got it. We'll reply to name@example.com.");
    banner.unmount();
  });

  it('expires the unanswered return ask when leaving', async () => {
    const banner = mount(CsatBanner, {
      props: { followup, returnAsk: { reference: 'CSF-EXAMPLE', product: 'diagramly' } },
    });
    expect(banner.text()).toContain("Last time you said Diagramly wasn't working well.");
    expect(banner.find('[role="radio"]').exists()).toBe(false);
    banner.unmount();
    expect(followup.answer).toHaveBeenCalledWith('CSF-EXAMPLE', 'return', { action: 'expire' });
    expect(evt('csat_displayed')).toBeUndefined();
  });

  it('emits csat_displayed once when the banner is shown', async () => {
    mount(CsatBanner);
    await flushPromises();
    const e = evt('csat_displayed');
    expect(e).toBeTruthy();
    expect(e![1]).toMatchObject({ feature_area: 'feedback', surface: 'editor' });
    expect(track.mock.calls.filter((c) => c[0] === 'csat_displayed')).toHaveLength(1);
  });

  it('does NOT emit csat_displayed on the no-trigger close path', async () => {
    pendingFresh = false;
    mount(CsatBanner);
    await flushPromises();
    expect(evt('csat_displayed')).toBeFalsy();
    expect(closeView).toHaveBeenCalled();
  });

  it('does NOT emit csat_displayed when the user is suppressed', async () => {
    suppressed = true;
    mount(CsatBanner);
    await flushPromises();
    expect(evt('csat_displayed')).toBeFalsy();
    expect(closeView).toHaveBeenCalled();
  });

  it('emits csat_submitted with the 1-5 rating (face index + 1)', async () => {
    const w = mount(CsatBanner);
    await flushPromises();
    await w.find('button[aria-label^="5 of 5"]').trigger('click'); // index 4 -> 5
    await w.find('button.pb-link-brand').trigger('click'); // Send
    const e = evt('csat_submitted');
    expect(e).toBeTruthy();
    expect(e![1]).toMatchObject({ feedback_score: 5 });
  });

  it('emits csat_dismissed; feedback_score undefined when no face was picked', async () => {
    const w = mount(CsatBanner);
    await flushPromises();
    await w.find('button.pb-link:not(.pb-link-brand)').trigger('click'); // Dismiss (no rating)
    const e = evt('csat_dismissed');
    expect(e).toBeTruthy();
    expect(e![1].feedback_score).toBeUndefined();
  });

  it('emits csat_dismissed with the rating when a face was picked first', async () => {
    const w = mount(CsatBanner);
    await flushPromises();
    await w.find('button[aria-label^="2 of 5"]').trigger('click'); // index 1 -> 2, moves to 'feedback'
    await w.find('button.pb-link:not(.pb-link-brand)').trigger('click'); // Dismiss
    const e = evt('csat_dismissed');
    expect(e).toBeTruthy();
    expect(e![1]).toMatchObject({ feedback_score: 2 });
  });
});
