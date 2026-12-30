import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

const { callRemote } = vi.hoisted(() => ({ callRemote: vi.fn() }));

// --- Mocks: isolate the banner from Forge, storage, and the suppression hook ---
const track = vi.fn();
const closeView = vi.fn();
const markSuppressed = vi.fn();
const followup = {
  start: vi.fn(),
  saveEmail: vi.fn(),
  read: vi.fn(),
  reply: vi.fn(),
  resolve: vi.fn(),
  markShown: vi.fn(),
};
const candidate = { reference: 'CSF-EXAMPLE', product: 'diagramly', replyId: 2, preview: 'We fixed export.' };
const messages = [
  { id: 1, author: 'user', body: 'Export failed', createdAt: '2026-12-12 00:00:00' },
  { id: 2, author: 'team', body: 'We fixed export.', createdAt: '2026-12-13 00:00:00' },
];
let pendingFresh = true;
let suppressed = false;

vi.mock('@forge/bridge', () => ({ view: { close: () => closeView() } }));
vi.mock('@/utils/requestUtil', () => ({ callRemote }));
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
    markSuppressed: () => markSuppressed(),
    clearSuppressed: vi.fn(),
  }),
}));

import CsatBanner from '@/components/CSAT/CsatBanner.vue';
import { csatFollowupTransport } from '@/components/CSAT/csatFollowupTransport';
import forgeGlobal from '@/model/globals/forgeGlobal';

const evt = (name: string) => track.mock.calls.find((c) => c[0] === name);

describe('CsatBanner analytics', () => {
  beforeEach(() => {
    track.mockClear();
    closeView.mockClear();
    markSuppressed.mockClear();
    pendingFresh = true;
    suppressed = false;
    followup.start.mockReset().mockResolvedValue('CSF-EXAMPLE');
    followup.saveEmail.mockReset().mockResolvedValue(undefined);
    followup.read.mockReset().mockResolvedValue({ score: 2, openingMessageId: 1, replyId: 2, status: 'replied', messages });
    followup.reply.mockReset().mockResolvedValue(undefined);
    followup.resolve.mockReset().mockResolvedValue(undefined);
    followup.markShown.mockReset().mockResolvedValue(undefined);
    callRemote.mockReset();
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

    expect(banner.text().includes('we read every comment')).toBe(expected);
    expect(banner.find('[placeholder="Work email"]').exists()).toBe(false);
    expect(banner.text().includes('This helps us improve')).toBe(!expected);
    expect(evt('csat_submitted')?.[1]).not.toHaveProperty('feedback_text');
    expect(followup.start).toHaveBeenCalledTimes(expected ? 1 : 0);
    banner.unmount();
  });

  it('uses the three-second baseline Thanks flow when conversations are off', async () => {
    callRemote.mockResolvedValueOnce({ disabled: true });
    const banner = mount(CsatBanner, { props: { followup: csatFollowupTransport } });
    await flushPromises();
    await banner.get('[aria-label^="2 of 5"]').trigger('click');
    await banner.get('input').setValue('Export failed');
    vi.useFakeTimers();
    try {
      await banner.get('button.pb-link-brand').trigger('click');
      expect(callRemote).toHaveBeenCalledWith('/api/csat-followup', 'POST', expect.objectContaining({ score: 2 }));
      expect(banner.text()).toContain('Thanks!');
      expect(banner.text()).not.toContain('Also email me');
      expect(evt('csat_submitted')?.[1]).toMatchObject({ feedback_score: 2 });
      expect(markSuppressed).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(2999);
      expect(closeView).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(closeView).toHaveBeenCalledOnce();
    } finally {
      banner.unmount();
      vi.useRealTimers();
    }
  });

  it.each([3, 4, 5])('completes score %i with a comment when the conversation cannot be saved', async score => {
    followup.start.mockRejectedValueOnce(new Error('D1 unavailable'));
    const banner = mount(CsatBanner, { props: { followup } });
    await flushPromises();
    await banner.get(`[aria-label^="${score} of 5"]`).trigger('click');
    await banner.get('input').setValue('A comment');
    await banner.get('button.pb-link-brand').trigger('click');
    await flushPromises();

    expect(followup.start).toHaveBeenCalledOnce();
    expect(evt('csat_submitted')?.[1]).toMatchObject({ feedback_score: score });
    expect(markSuppressed).toHaveBeenCalledOnce();
    expect(banner.text()).toContain('Thanks!');
    expect(banner.find('[role="alert"]').exists()).toBe(false);
    banner.unmount();
  });

  // A comment that did not reach the conversation store goes out on the event.
  async function send(score: number, comment: string, transport: object = followup) {
    const banner = mount(CsatBanner, { props: { followup: transport as typeof followup } });
    await flushPromises();
    await banner.get(`[aria-label^="${score} of 5"]`).trigger('click');
    await banner.get('input').setValue(comment);
    await banner.get('button.pb-link-brand').trigger('click');
    await flushPromises();
    banner.unmount();
  }

  it.each([1, 3, 5])('keeps the comment of a %i/5 rating when conversations are off', async score => {
    callRemote.mockResolvedValueOnce({ disabled: true });
    await send(score, 'Export failed', csatFollowupTransport);
    expect(evt('csat_submitted')?.[1]).toMatchObject({ feedback_score: score, feedback_text: ['Export failed'] });
  });

  it.each([3, 4, 5])('keeps the comment of a %i/5 rating when the save fails', async score => {
    followup.start.mockRejectedValueOnce(new Error('D1 unavailable'));
    await send(score, 'Export failed');
    expect(evt('csat_submitted')?.[1]).toMatchObject({ feedback_text: ['Export failed'] });
  });

  it('keeps the comment when the save is still pending at the deadline', async () => {
    followup.start.mockReturnValueOnce(new Promise(() => {}));
    vi.useFakeTimers();
    try {
      await send(5, 'Export failed');
      await vi.advanceTimersByTimeAsync(1500);
      expect(evt('csat_submitted')?.[1]).toMatchObject({ feedback_text: ['Export failed'] });
    } finally {
      vi.useRealTimers();
    }
  });

  // Mixpanel cuts a string at 255 bytes and a list property at 8 KB.
  it('splits the longest comment into parts Mixpanel keeps whole', async () => {
    const comment = 'a'.repeat(254) + '🙂'.repeat(100) + '图'.repeat(3546);
    followup.start.mockRejectedValueOnce(new Error('D1 unavailable'));
    await send(4, comment);
    const { feedback_text, feedback_text_more } = evt('csat_submitted')![1];
    expect([...feedback_text, ...feedback_text_more].join('')).toBe(comment);
    for (const list of [feedback_text, feedback_text_more]) {
      expect(new TextEncoder().encode(JSON.stringify(list)).length).toBeLessThanOrEqual(8192);
      for (const part of list) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(255);
    }
  });

  it('shows Thanks at the deadline for a 5/5 comment and disregards the late reference', async () => {
    let finish!: (reference: string) => void;
    followup.start.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const banner = mount(CsatBanner, { props: { followup } });
    await flushPromises();
    await banner.get('[aria-label^="5 of 5"]').trigger('click');
    await banner.get('input').setValue('A comment');
    vi.useFakeTimers();
    try {
      await banner.get('button.pb-link-brand').trigger('click');
      await vi.advanceTimersByTimeAsync(1499);
      expect(banner.text()).not.toContain('Thanks!');
      await vi.advanceTimersByTimeAsync(1);
      expect(banner.text()).toContain('Thanks!');
      expect(evt('csat_submitted')?.[1]).toMatchObject({ feedback_score: 5 });
      expect(markSuppressed).toHaveBeenCalledOnce();
      finish('CSF-EXAMPLE');
      await vi.advanceTimersByTimeAsync(0);
      expect(banner.text()).toContain('Thanks!');
    } finally {
      banner.unmount();
      vi.useRealTimers();
    }
  });

  it('omits the score from a later user reply when the opening message is outside the history window', async () => {
    const laterReply = { ...messages[0], id: 3, body: 'Tried again' };
    followup.read.mockResolvedValueOnce({ score: 2, openingMessageId: 1, replyId: 4, status: 'replied', messages: [laterReply] });
    const banner = mount(CsatBanner, { props: { followup, replyNotice: candidate } });
    await banner.findAll('button').find(button => button.text() === 'View reply')!.trigger('click');
    await flushPromises();
    expect(banner.get('li').text()).toContain('Tried again');
    expect(banner.get('li').text()).not.toContain('rated');
    banner.unmount();
  });

  it('keeps a low score retryable when opening the conversation fails', async () => {
    followup.start.mockRejectedValueOnce(new Error('D1 unavailable'));
    const banner = mount(CsatBanner, { props: { followup } });
    await flushPromises();
    await banner.get('[aria-label^="2 of 5"]').trigger('click');
    await banner.get('button.pb-link-brand').trigger('click');
    await flushPromises();
    expect(banner.get('[role="alert"]').text()).toBe('Could not save. Please try again.');
    expect(markSuppressed).not.toHaveBeenCalled();
    expect(evt('csat_submitted')).toBeUndefined();
    await banner.get('button.pb-link-brand').trigger('click');
    await flushPromises();
    expect(followup.start.mock.calls[0]).toEqual(followup.start.mock.calls[1]);
    expect(evt('csat_submitted')?.[1]).toMatchObject({ feedback_score: 2 });
    banner.unmount();
  });

  it('keeps the initial prompt open and preserves the address on a failed save', async () => {
    followup.saveEmail.mockRejectedValueOnce(new Error('D1 unavailable'));
    const banner = mount(CsatBanner, { props: { followup } });
    await flushPromises();
    await banner.get('[aria-label^="1 of 5"]').trigger('click');
    await banner.get('button.pb-link-brand').trigger('click');
    await flushPromises();
    await banner.findAll('button').find(button => button.text() === 'Also email me')!.trigger('click');
    const input = banner.get('[placeholder="Work email"]');

    await input.setValue('invalid');
    await banner.get('form').trigger('submit');
    expect(followup.saveEmail).not.toHaveBeenCalled();
    expect(banner.get('[role="alert"]').text()).toBe('Enter a valid email address.');

    await input.setValue('name@example.com');
    await banner.get('form').trigger('submit');
    await flushPromises();
    expect(banner.get('[role="alert"]').text()).toBe('Could not save. Please try again.');
    expect((input.element as HTMLInputElement).value).toBe('name@example.com');
    expect(closeView).not.toHaveBeenCalled();

    await banner.get('form').trigger('submit');
    await flushPromises();
    expect(banner.get('[role="status"]').text()).toBe("Got it. We'll reply here and by email.");
    banner.unmount();
  });

  it('views and replies to a team message in the same banner', async () => {
    const banner = mount(CsatBanner, { props: { followup, replyNotice: candidate } });
    expect(banner.text()).toContain('The Diagramly team replied to your feedback');
    expect(banner.find('[role="radio"]').exists()).toBe(false);
    await banner.findAll('button').find(button => button.text() === 'View reply')!.trigger('click');
    await flushPromises();
    expect(banner.text()).toContain('Your feedback to the Diagramly team');
    expect(banner.get('li').text()).toContain('rated 2/5');
    expect(banner.text()).toContain('Export failed');
    await banner.get('textarea').setValue('Thanks, export works.');
    await banner.get('form').trigger('submit');
    await flushPromises();
    expect(followup.reply).toHaveBeenCalledWith('CSF-EXAMPLE', 2, expect.any(String), 'Thanks, export works.');
    expect(banner.get('[role="status"]').text()).toBe("Sent. We'll reply here.");
    banner.unmount();
    expect(evt('csat_displayed')).toBeUndefined();
  });

  it('opens an overflowing thread scrolled to its newest message', async () => {
    const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(228);
    const banner = mount(CsatBanner, { props: { followup, replyNotice: candidate } });
    try {
      await banner.get('button.pb-link-brand').trigger('click');
      await flushPromises();
      const list = banner.get<HTMLOListElement>('.pb-messages').element;
      expect(list.lastElementChild?.textContent).toContain('We fixed export.');
      expect(list.scrollTop).toBe(228);
    } finally {
      banner.unmount();
      scrollHeight.mockRestore();
    }
  });

  it('leaves an unanswered team reply eligible for another mount when dismissed', async () => {
    const banner = mount(CsatBanner, { props: { followup, replyNotice: candidate } });
    await banner.findAll('button').find(button => button.text() === 'Dismiss')!.trigger('click');
    await flushPromises();
    expect(closeView).toHaveBeenCalledOnce();
    expect(followup.reply).not.toHaveBeenCalled();
    expect(followup.resolve).not.toHaveBeenCalled();
    banner.unmount();
  });

  it('resolves an opened thread using the team reply the user saw', async () => {
    const banner = mount(CsatBanner, { props: { followup, replyNotice: candidate } });
    await banner.findAll('button').find(button => button.text() === 'View reply')!.trigger('click');
    await flushPromises();
    await banner.findAll('button').find(button => button.text() === 'Resolved, thanks')!.trigger('click');
    await flushPromises();
    expect(followup.resolve).toHaveBeenCalledWith('CSF-EXAMPLE', 2);
    expect(closeView).toHaveBeenCalledOnce();
    banner.unmount();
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
