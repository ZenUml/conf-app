import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Owner decision 2026-12-10, Figma Conf App 01.05 (node 854-1190): the editor
// opened an existing macro whose saved diagram could not be loaded. It says so,
// Publish is off, and nothing the editor holds can replace the saved diagram.

const h = vi.hoisted(() => ({
  close: vi.fn(),
  reload: vi.fn(),
  makeDebouncedDraftSaver: vi.fn(),
  loadDraft: vi.fn(),
}));

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }));
vi.mock('@/model/globals/forgeGlobal', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getView: vi.fn(async () => ({ close: h.close })),
}));
vi.mock('@/utils/loadFailedRetry', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  reloadViewer: h.reload,
}));
vi.mock('@/utils/draftStore', async (importOriginal) => {
  const actual = await importOriginal<any>();
  h.makeDebouncedDraftSaver.mockImplementation(actual.makeDebouncedDraftSaver);
  h.loadDraft.mockImplementation(actual.loadDraft);
  return { ...actual, makeDebouncedDraftSaver: h.makeDebouncedDraftSaver, loadDraft: h.loadDraft };
});

import Header from '@/components/Header/Header.vue';
import { NULL_DIAGRAM } from '@/model/Diagram/Diagram';
import store from '@/model/store2/';
import { dismissSaveFailureNotice } from '@/utils/saveFailureNotice';

enableAutoUnmount(afterEach);

const notice = () => document.querySelector<HTMLElement>('[data-zenuml-save-failure-notice]');
const noticeButton = (text: string) =>
  [...(notice()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === text) as HTMLButtonElement;
const publishButton = (w: ReturnType<typeof mount<any>>) =>
  w.find('[data-testid="publish-button"], button.publish-button, button[aria-label="Publish"]');

describe('Header — the saved diagram could not be loaded (01.05)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dismissSaveFailureNotice();
    // A title and local-first ON (review F2): neither the empty-title rule
    // nor the flag can keep Publish off, so only loadError does.
    store.state.diagram = {
      ...NULL_DIAGRAM,
      id: 'cc-1',
      title: 'Orders',
      loadError: { directFetchStatus: 'other_error', httpStatus: 403, errorClass: 'structured' },
    } as any;
  });
  afterEach(() => dismissSaveFailureNotice());

  it('shows the warning and turns Publish off', async () => {
    const w = mount(Header, { global: { plugins: [store] }, data: () => ({ localFirstOn: true }) });
    await flushPromises();
    expect(notice()?.getAttribute('data-kind')).toBe('load-failed');
    expect(publishButton(w).attributes('disabled')).toBeDefined();
  });

  // Review F5/F6: the editor behind the warning is inert and focus starts on
  // Close editor.
  it('makes the editor read-only and focuses Close editor', async () => {
    const w = mount(Header, { global: { plugins: [store] }, attachTo: document.body });
    await flushPromises();
    expect(w.element.closest('[inert]')).not.toBeNull();
    expect(document.activeElement).toBe(noticeButton('Close editor'));
  });

  it('opens no starter gallery and keeps no draft of the empty editor', async () => {
    const w = mount(Header, { global: { plugins: [store] } });
    await flushPromises();
    expect((w.vm as any).isTemplateGalleryOpen).toBe(false);
    expect(h.loadDraft).not.toHaveBeenCalled();
    expect(h.makeDebouncedDraftSaver).not.toHaveBeenCalled();
  });

  it('Close editor closes without saving; Try again loads the editor again', async () => {
    mount(Header, { global: { plugins: [store] } });
    await flushPromises();
    noticeButton('Close editor').click();
    await flushPromises();
    expect(h.close).toHaveBeenCalledTimes(1);
    noticeButton('Try again').click();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('control: a diagram that loaded shows no warning and keeps Publish on', async () => {
    store.state.diagram = { ...NULL_DIAGRAM, id: 'cc-1', title: 'Orders', code: 'A->B: hi', diagramType: 'sequence' } as any;
    const w = mount(Header, { global: { plugins: [store] } });
    await flushPromises();
    expect(notice()).toBeNull();
    expect(publishButton(w).attributes('disabled')).toBeUndefined();
  });
});
