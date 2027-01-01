import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import SyncStatusIcon from './SyncStatusIcon.vue';

describe('SyncStatusIcon', () => {
  it('shows nothing when synced (or for anyone without a local copy)', () => {
    const w = mount(SyncStatusIcon, { props: { status: { state: null, operation: null } } });
    expect(w.find('[data-testid="sync-status-icon"]').exists()).toBe(false);
  });

  it('shows the cloud-arrow-up icon and the create tooltip on hover', async () => {
    const w = mount(SyncStatusIcon, { props: { status: { state: 'not_synced', operation: 'create' } } });
    const icon = w.find('[data-testid="sync-status-icon"]');
    expect(icon.classes()).toContain('sync-status--not-synced');
    await icon.trigger('mouseenter');
    expect(w.find('.sync-status-tip-title').text()).toBe('Not synced yet');
    expect(w.find('.sync-status-tip-body').text()).toBe('Only you can see this diagram. It is saved in this browser. Will retry later.');
  });

  it('gives a focused keyboard user and a screen reader the Failed text for a new diagram', async () => {
    const w = mount(SyncStatusIcon, { props: { status: { state: 'failed', operation: 'create' } } });
    const icon = w.find('[data-testid="sync-status-icon"]');
    const body = 'Only you can see this diagram. Ask a space admin for the "Add attachments" permission, then open this page again in this browser.';
    expect(icon.attributes('tabindex')).toBe('0');
    expect(icon.attributes('aria-label')).toBe(`Not synced. ${body}`);
    await icon.trigger('focus');
    expect(w.find('.sync-status-tip-body').text()).toBe(body);
  });

  it('shows the rotating sync icon while syncing', () => {
    const w = mount(SyncStatusIcon, { props: { status: { state: 'syncing', operation: 'update' } } });
    expect(w.find('.sync-status-glyph--spin').exists()).toBe(true);
    expect(w.find('[data-testid="sync-status-icon"]').attributes('aria-label')).toBe('Syncing…');
  });
});
