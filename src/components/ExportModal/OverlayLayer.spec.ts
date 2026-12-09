import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import OverlayLayer from './OverlayLayer.vue';
import { exportStateKey, useExportState, type ExportState } from './useExportState';

function mountWith(state: ExportState) {
  return mount(OverlayLayer, { global: { provide: { [exportStateKey as symbol]: state } } });
}

describe('OverlayLayer', () => {
  it('throws when no export state is provided', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => mount(OverlayLayer)).toThrow('[OverlayLayer] Missing export state injection');
    warn.mockRestore();
  });

  it('renders nothing while there is no annotation and no active tool', () => {
    const wrapper = mountWith(useExportState());
    expect(wrapper.find('svg.overlay-layer').exists()).toBe(false);
  });

  it('renders the note text from the injected state and selects it on click', async () => {
    const state = useExportState();
    state.note.text = 'Hello note';
    const wrapper = mountWith(state);
    const note = wrapper.find('g.note-overlay');
    expect(note.find('text').text()).toBe('Hello note');
    await note.trigger('click');
    expect(state.selectedAnnotation.value).toBe('note');
  });

  it('renders the arrow once arrow points are placed', async () => {
    const state = useExportState();
    const wrapper = mountWith(state);
    state.arrowPoints.value = { start: { x: 0.1, y: 0.1 }, end: { x: 0.5, y: 0.5 } };
    state.arrowInteraction.value = 'placed';
    await nextTick();
    expect(wrapper.find('g.arrow-overlay').exists()).toBe(true);
    expect(wrapper.find('g.arrow-overlay line').exists()).toBe(true);
  });

  it('becomes interactive while a tool is active', async () => {
    const state = useExportState();
    const wrapper = mountWith(state);
    state.activeTool.value = 'arrow';
    await nextTick();
    const svg = wrapper.find('svg.overlay-layer');
    expect(svg.exists()).toBe(true);
    expect(svg.attributes('tabindex')).toBe('0');
  });
});
