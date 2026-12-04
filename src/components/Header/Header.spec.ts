import EventBus from '@/EventBus';
import {mount, flushPromises, enableAutoUnmount} from '@vue/test-utils'
import {afterEach, vi} from 'vitest'
import Header from '@/components/Header/Header.vue'
import {DiagramType} from "@/model/Diagram/Diagram";
import {getTemplatesForType} from "@/model/Diagram/EditorTemplates";
import store from "@/model/store2/";
import Example from "@/utils/sequence/Example";

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
}))
vi.mock('@/apis/aiTitleFeatureFlag', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/apis/aiTitleFeatureFlag')>()
  return { ...actual, isAiChatEnabled: vi.fn().mockResolvedValue(true) }
})
vi.mock('@/utils/draftStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/draftStore')>()
  return { ...actual, flushDraftForSaveFailure: vi.fn(() => true) }
})
import {trackAnalyticsEvent} from '@/utils/analytics/trackAnalyticsEvent'
import {flushDraftForSaveFailure} from '@/utils/draftStore'
import * as forgeGlobalModule from '@/model/globals/forgeGlobal'
import {dismissTransientSaveFailureNotice} from '@/utils/saveFailureNotice'
import {isAiChatEnabled} from '@/apis/aiTitleFeatureFlag'
import {markStarterGalleryAutoOpened} from '@/utils/starterGallery/autoOpenMarker'

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.mocked(isAiChatEnabled).mockResolvedValue(true)
  vi.mocked(trackAnalyticsEvent).mockClear()
})

describe('Header', () => {
  it('should render correctly', async () => {
    store.commit('updateDiagramType', DiagramType.Sequence);
    const headerWrapper = mount(Header, {
      global: {
        plugins: [store]
      }
    })

    // Find tab buttons through TabSwitcher component
    const tabButtons = headerWrapper.findAll('.tab-switcher button');
    expect(tabButtons).toHaveLength(4);

    const sequenceButton = tabButtons[0];
    const mermaidButton = tabButtons[1];

    // Sequence tab starts selected with its accent underline.
    expect(sequenceButton.classes()).toContain('after:bg-[#0094D9]')
    expect(sequenceButton.classes()).toContain('text-[#054E76]')
    expect(mermaidButton.classes()).not.toContain('after:bg-[#FF3670]')

    // click to switch to mermaid
    expect(store.state.diagram.diagramType).toBe(DiagramType.Sequence);
    await mermaidButton.trigger('click');
    await headerWrapper.vm.$nextTick()

    expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
    expect(mermaidButton.classes()).toContain('after:bg-[#FF3670]')
    expect(mermaidButton.classes()).toContain('text-[#8E0F33]')
  })

  it('shows the independently flagged AI Chat action and emits toggle', async () => {
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.isNew = false
    const wrapper = mount(Header, {
      props: { aiChatOpen: true },
      global: { plugins: [store] },
    })
    await flushPromises()

    const toggle = wrapper.get('[data-testid="ai-chat-toggle"]')
    expect(toggle.classes()).toContain('bg-violet-100')
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('ai_chat_button_shown', {
      feature_area: 'ai',
      surface: 'editor',
      macro_type: DiagramType.Sequence,
    })
    await toggle.trigger('click')

    expect(wrapper.emitted('toggle-ai-chat')).toHaveLength(1)
  })

  it('carries no code-panel control at all — the panel owns its own', async () => {
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.isNew = false
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await flushPromises()

    // Hiding and showing the source pane both happen at the pane's own edge
    // (Workspace.vue renders those controls). A toggle creeping back into the
    // toolbar would put a third, distant control on the same state.
    expect(wrapper.find('[data-testid="code-panel-toggle"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Hide code')
    expect(wrapper.text()).not.toContain('Show code')
  })

  it('tracks each AI Chat button visibility transition without counting re-renders', async () => {
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.isNew = false
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await flushPromises()

    expect(vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'ai_chat_button_shown')).toHaveLength(1)
    await wrapper.vm.$forceUpdate()
    await wrapper.vm.$nextTick()
    expect(vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'ai_chat_button_shown')).toHaveLength(1)

    store.commit('updateDiagramType', DiagramType.Graph)
    await wrapper.vm.$nextTick()
    store.commit('updateDiagramType', DiagramType.Mermaid)
    await wrapper.vm.$nextTick()
    expect(vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'ai_chat_button_shown')).toHaveLength(2)
  })

  it('hides AI Chat when its feature flag is disabled', async () => {
    vi.mocked(isAiChatEnabled).mockResolvedValue(false)
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.isNew = false
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await flushPromises()

    expect(wrapper.find('[data-testid="ai-chat-toggle"]').exists()).toBe(false)
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_chat_button_shown', expect.anything())
  })

  it('hides AI Chat for Graph diagrams', async () => {
    store.commit('updateDiagramType', DiagramType.Graph)
    store.state.diagram.isNew = false
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await flushPromises()

    expect(wrapper.find('[data-testid="ai-chat-toggle"]').exists()).toBe(false)
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('ai_chat_button_shown', expect.anything())
  })

  describe('the remembered diagram type', () => {
    function mountWith(diagram: Record<string, unknown>) {
      store.state.diagram = { ...store.state.diagram, ...diagram } as any;
      return mount(Header, { global: { plugins: [store] } });
    }

    afterEach(() => localStorage.removeItem('zenuml-preferred-diagram-type'));

    it('still applies to a new diagram nobody asked a type for', async () => {
      localStorage.setItem('zenuml-preferred-diagram-type', DiagramType.Mermaid);
      const w = mountWith({ isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
      await w.vm.$nextTick();

      expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
    });

    it('applies before the AI Chat flag answers, not after its round trip', () => {
      // The preference must land in mount's synchronous part. forgeIndex reads
      // doc.diagramType (the same object as store.state.diagram) right after
      // mountRoot to label macro_create_started, and the Sequence placeholder
      // renders — firing macro_viewed(sequence) — while mounted() awaits. With
      // the flag read ahead of this block, every new Lite diagram with a
      // remembered Mermaid preference was counted as a sequence create and
      // view from 2026-08-31 (v2026.08.302214-lite).
      vi.mocked(isAiChatEnabled).mockReturnValue(new Promise(() => {}));
      localStorage.setItem('zenuml-preferred-diagram-type', DiagramType.Mermaid);
      mountWith({ isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });

      expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
    });

    it('still installs draft protection when reading the preference throws', async () => {
      // Storage can throw (blocked site data, sandboxed iframe). mounted() must
      // not reject before the draft saver / restore handler / close guard exist.
      const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key: string) => {
        if (key === 'zenuml-preferred-diagram-type') throw new DOMException('denied', 'SecurityError');
        return null;
      });
      try {
        const w = mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence, title: 'T' });
        await flushPromises();

        // The draft-restore handler is registered at the end of mounted().
        EventBus.$emit('draft-restore', { scope: 'new:diagram', draft: { code: 'Restored->Me: hi', title: 'Restored', diagramType: 'sequence', buffers: {} } });
        await w.vm.$nextTick();
        expect(store.state.diagram.title).toBe('Restored');
        expect(store.state.diagram.diagramType).toBe(DiagramType.Sequence);
      } finally {
        spy.mockRestore();
      }
    });

    it('still switches the diagram type when saving the preference throws', async () => {
      const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('quota', 'QuotaExceededError');
      });
      try {
        const w = mountWith({ id: 'x1', isNew: false, typeRequested: false, diagramType: DiagramType.Sequence });
        await flushPromises();
        expect(() => { (w.vm as any).diagramType = DiagramType.Mermaid; }).not.toThrow();
        expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
      } finally {
        spy.mockRestore();
      }
    });

    it('never overrules a type the user just picked', async () => {
      // The byline's picker (and a pasted /new/<type> link) seed the doc and set
      // typeRequested. Without this guard the preference won, so choosing
      // Flowchart opened a Sequence editor for anyone whose last diagram was a
      // sequence — which is most people.
      localStorage.setItem('zenuml-preferred-diagram-type', DiagramType.Sequence);
      const w = mountWith({ isNew: true, typeRequested: true, diagramType: DiagramType.Mermaid });
      await w.vm.$nextTick();

      expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
    });
  })
})

describe('Header — macro_type_changed telemetry (#562)', () => {
  beforeEach(async () => {
    vi.mocked(trackAnalyticsEvent).mockClear();
    localStorage.removeItem('zenuml-preferred-diagram-type');
    store.state.diagram = {
      ...store.state.diagram,
      id: '',
      isNew: true,
      typeRequested: true,
      title: 'Telemetry test',
      diagramType: DiagramType.Sequence,
      code: 'Alice->Bob: hello',
      mermaidCode: '',
      plantUmlCode: '',
    } as any;
    await flushPromises();
    store.commit('updateDiagramType', DiagramType.Sequence);
  });

  it('reports the observed new-macro Sequence → Mermaid tab switch', async () => {
    const wrapper = mount(Header, { global: { plugins: [store] } });
    const mermaidButton = wrapper.findAll('.tab-switcher button')[1];

    await mermaidButton.trigger('click');

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('macro_type_changed', {
      feature_area: 'macro',
      surface: 'editor',
      macro_type: DiagramType.Mermaid,
      from_macro_type: DiagramType.Sequence,
      to_macro_type: DiagramType.Mermaid,
      operation_mode: 'create',
      type_requested: true,
      is_new_macro: true,
    });
  });

  it('does not report a type change when the active tab is selected again', async () => {
    const wrapper = mount(Header, { global: { plugins: [store] } });
    const sequenceButton = wrapper.findAll('.tab-switcher button')[0];

    await sequenceButton.trigger('click');

    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('macro_type_changed', expect.anything());
  });

  it('reports an existing-macro tab switch as edit mode', async () => {
    store.state.diagram.id = 'existing-custom-content-id';
    store.state.diagram.typeRequested = false;
    store.commit('updateDiagramType', DiagramType.Sequence);
    const wrapper = mount(Header, { global: { plugins: [store] } });
    const plantUmlButton = wrapper.findAll('.tab-switcher button')[2];

    await plantUmlButton.trigger('click');

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('macro_type_changed', expect.objectContaining({
      macro_type: DiagramType.PlantUml,
      from_macro_type: DiagramType.Sequence,
      to_macro_type: DiagramType.PlantUml,
      operation_mode: 'edit',
      type_requested: false,
      is_new_macro: false,
    }));
  });

  it('reports each step of a multi-tab switch in order', async () => {
    const wrapper = mount(Header, { global: { plugins: [store] } });
    const [sequenceButton, mermaidButton, plantUmlButton] = wrapper.findAll('.tab-switcher button');

    await mermaidButton.trigger('click');
    await plantUmlButton.trigger('click');

    const changes = vi.mocked(trackAnalyticsEvent).mock.calls
      .filter(([eventName]) => eventName === 'macro_type_changed')
      .map(([, properties]) => [properties.from_macro_type, properties.to_macro_type]);
    expect(changes).toEqual([
      [DiagramType.Sequence, DiagramType.Mermaid],
      [DiagramType.Mermaid, DiagramType.PlantUml],
    ]);
    expect(sequenceButton.attributes('aria-selected')).toBe('false');
  });
});

describe('Header — starter-template gallery (#334)', () => {
  beforeEach(() => {
    vi.mocked(trackAnalyticsEvent).mockClear();
    // These tests open the gallery by hand. Without the auto-open marker, an
    // empty new macro also opens it on mount, and which tests hit that depends
    // on the order they run in.
    localStorage.clear();
    for (const cloudId of ['test-cloud', 'unknown-cloud']) {
      for (const type of Object.values(DiagramType)) {
        markStarterGalleryAutoOpened(cloudId, type);
      }
    }
    store.commit('updateDiagramType', DiagramType.Sequence);
    store.state.diagram.id = '';
    store.state.diagram.code = '';
  })

  it('opens the gallery and fires editor_template_gallery_opened for a new macro', async () => {
    const wrapper = mount(Header, { global: { plugins: [store] } })

    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(false)

    const templatesButton = wrapper.findAll('button').find(b => b.text().includes('Templates'))!
    await templatesButton.trigger('click')

    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(true)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('editor_template_gallery_opened', expect.objectContaining({
      feature_area: 'macro',
      surface: 'editor',
      macro_type: DiagramType.Sequence,
      is_new_macro: true,
      template_gallery_trigger: 'manual',
    }))
  })

  it('fires editor_starter_shown once when the gallery opens on an empty new macro', async () => {
    const wrapper = mount(Header, { global: { plugins: [store] } })

    const templatesButton = wrapper.findAll('button').find(b => b.text().includes('Templates'))!
    await templatesButton.trigger('click')

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('editor_starter_shown', expect.objectContaining({
      feature_area: 'macro',
      surface: 'editor',
      macro_type: DiagramType.Sequence,
      entry_point: 'macro_toolbar',
      trigger: 'manual',
    }))
    expect(vi.mocked(trackAnalyticsEvent).mock.calls.filter(c => c[0] === 'editor_starter_shown')).toHaveLength(1)
  })

  it('does not fire editor_starter_shown when opening the gallery for an existing macro', async () => {
    store.state.diagram.id = 'existing-cc-id'
    const wrapper = mount(Header, { global: { plugins: [store] } })

    const templatesButton = wrapper.findAll('button').find(b => b.text().includes('Templates'))!
    await templatesButton.trigger('click')

    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('editor_starter_shown', expect.anything())
  })

  it('does not fire editor_starter_shown when a new macro already has code (e.g. a restored draft)', async () => {
    store.state.diagram.code = 'A->B: hi'
    const wrapper = mount(Header, { global: { plugins: [store] } })

    const templatesButton = wrapper.findAll('button').find(b => b.text().includes('Templates'))!
    await templatesButton.trigger('click')

    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('editor_starter_shown', expect.anything())
  })

  it('applying a template writes its DSL into the store code field, fires editor_template_applied, and closes the gallery', async () => {
    store.state.diagram.id = 'existing-cc-id' // editing an existing macro -> is_new_macro: false
    const wrapper = mount(Header, { global: { plugins: [store] } })

    const buttons = wrapper.findAll('button')
    const templatesButton = buttons.find(b => b.text().includes('Templates'))!
    await templatesButton.trigger('click')

    const templates = getTemplatesForType(DiagramType.Sequence)
    const useButtons = wrapper.findAll('[data-testid="template-use-button"]')
    expect(useButtons.length).toBe(templates.length)

    await useButtons[0].trigger('click')

    expect(store.state.diagram.code).toBe(templates[0].dsl)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('editor_template_applied', expect.objectContaining({
      feature_area: 'macro',
      surface: 'editor',
      template_id: templates[0].id,
      macro_type: DiagramType.Sequence,
      is_new_macro: false,
    }))

    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(false)
  })

  it('applying a mermaid template writes to mermaidCode, not code', async () => {
    store.commit('updateDiagramType', DiagramType.Mermaid)
    const wrapper = mount(Header, { global: { plugins: [store] } })

    const buttons = wrapper.findAll('button')
    const templatesButton = buttons.find(b => b.text().includes('Templates'))!
    await templatesButton.trigger('click')

    const templates = getTemplatesForType(DiagramType.Mermaid)
    const useButtons = wrapper.findAll('[data-testid="template-use-button"]')
    await useButtons[0].trigger('click')

    expect(store.state.diagram.mermaidCode).toBe(templates[0].dsl)
  })

  it('closing the gallery does not touch the store or fire editor_template_applied', async () => {
    const wrapper = mount(Header, { global: { plugins: [store] } })

    const buttons = wrapper.findAll('button')
    const templatesButton = buttons.find(b => b.text().includes('Templates'))!
    await templatesButton.trigger('click')

    await wrapper.find('[data-testid="template-gallery-close"]').trigger('click')

    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(false)
    expect(store.state.diagram.code).toBe('')
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('editor_template_applied', expect.anything())
  })

  it('closes the gallery if diagramType changes while it is open (no focus trap on the overlay)', async () => {
    const wrapper = mount(Header, { global: { plugins: [store] } })

    const templatesButton = wrapper.findAll('button').find(b => b.text().includes('Templates'))!
    await templatesButton.trigger('click')
    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(true)

    store.commit('updateDiagramType', DiagramType.Mermaid)
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(false)
  })
})

describe('Header — starter-template gallery auto-open (onboarding funnel)', () => {
  const AUTO_OPEN_KEY = 'zenuml.starterGalleryAutoOpened.test-cloud.sequence'

  beforeEach(() => {
    vi.mocked(trackAnalyticsEvent).mockClear()
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.id = ''
    store.state.diagram.code = ''
    store.state.diagram.isNew = false
    // The marker key embeds the cached cloud id, which is 'unknown-cloud' when
    // another test ran first; clear every marker, not just the test-cloud ones.
    localStorage.clear()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('opens the gallery exactly once on mount for an empty new macro', async () => {
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await wrapper.vm.$nextTick()
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(true)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('editor_template_gallery_opened', expect.objectContaining({
      macro_type: DiagramType.Sequence,
      is_new_macro: true,
      template_gallery_trigger: 'auto_first_open',
    }))
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('editor_starter_shown', expect.objectContaining({
      macro_type: DiagramType.Sequence,
      trigger: 'auto_first_open',
    }))
    expect(vi.mocked(trackAnalyticsEvent).mock.calls.filter(c => c[0] === 'editor_starter_shown')).toHaveLength(1)
    expect(localStorage.getItem(AUTO_OPEN_KEY)).toBe('1')
  })

  it('does not auto-open when the new macro already has code', async () => {
    store.state.diagram.code = 'A->B: hi'
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await wrapper.vm.$nextTick()
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(false)
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('editor_starter_shown', expect.anything())
  })

  // Regression for the 2026-08-18 overnight-run spot check: forgeIndex.ts's
  // real new-macro path never sets code to '' — it seeds Example.Sequence /
  // .Mermaid / .PlantUml with isNew: true (see forgeIndex.ts's fallback doc
  // construction). A store fixture with code: '' does not exercise that, so
  // this test reproduces the actual mounted-state shape a fresh Confluence
  // macro insert produces.
  it('auto-opens when the new macro still holds the untouched seed example (real forgeIndex.ts shape)', async () => {
    store.state.diagram.isNew = true
    store.state.diagram.code = Example.Sequence
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await wrapper.vm.$nextTick()
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(true)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('editor_starter_shown', expect.objectContaining({
      macro_type: DiagramType.Sequence,
      trigger: 'auto_first_open',
    }))
  })

  it('does not auto-open when editing an existing macro', async () => {
    store.state.diagram.id = 'existing-cc-id'
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await wrapper.vm.$nextTick()
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(false)
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('editor_starter_shown', expect.anything())
  })

  it('a second mount after dismissal does not re-open the gallery', async () => {
    const first = mount(Header, { global: { plugins: [store] } })
    await first.vm.$nextTick()
    await flushPromises()
    await first.vm.$nextTick()
    expect(first.find('[data-testid="template-gallery"]').exists()).toBe(true)

    await first.find('[data-testid="template-gallery-close"]').trigger('click')
    await first.vm.$nextTick()
    expect(first.find('[data-testid="template-gallery"]').exists()).toBe(false)
    first.unmount()

    vi.mocked(trackAnalyticsEvent).mockClear()
    const second = mount(Header, { global: { plugins: [store] } })
    await second.vm.$nextTick()
    await flushPromises()
    await second.vm.$nextTick()

    expect(second.find('[data-testid="template-gallery"]').exists()).toBe(false)
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('editor_starter_shown', expect.anything())
  })

  it('the manual Templates button still reports trigger "manual" even after an auto-open marker exists', async () => {
    localStorage.setItem(AUTO_OPEN_KEY, '1')
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await wrapper.vm.$nextTick()
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(false)

    vi.mocked(trackAnalyticsEvent).mockClear()
    const templatesButton = wrapper.findAll('button').find(b => b.text().includes('Templates'))!
    await templatesButton.trigger('click')

    expect(trackAnalyticsEvent).toHaveBeenCalledWith('editor_template_gallery_opened', expect.objectContaining({
      template_gallery_trigger: 'manual',
    }))
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('editor_starter_shown', expect.objectContaining({
      trigger: 'manual',
      entry_point: 'macro_toolbar',
    }))
  })

  it('applying a template from the auto-opened gallery behaves identically to the manual path', async () => {
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await wrapper.vm.$nextTick()
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(true)

    const templates = getTemplatesForType(DiagramType.Sequence)
    const useButtons = wrapper.findAll('[data-testid="template-use-button"]')
    await useButtons[0].trigger('click')

    expect(store.state.diagram.code).toBe(templates[0].dsl)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('editor_template_applied', expect.objectContaining({
      template_id: templates[0].id,
      macro_type: DiagramType.Sequence,
      is_new_macro: true,
    }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(false)
  })
})


describe('Markdown tab discovery and draft restore', () => {
  it('offers recovery for intentionally empty Markdown when the saved tab was untouched', async () => {
    store.state.diagram = { id: 'empty-md', diagramType: DiagramType.Mermaid, mermaidCode: 'flowchart LR\nA-->B', title: 'Doc', isNew: false } as any;
    const wrapper = mount(Header, { global: { plugins: [store] } });
    await flushPromises();
    const draft = (wrapper.vm as any).currentDraft();
    draft.buffers.markdown = '';
    expect((wrapper.vm as any).draftDiffers(draft)).toBe(true);
    wrapper.unmount();
  });
  it('shows a labelled Markdown tab, seeds Mermaid once, and restores into the correct type', async () => {
    store.state.diagram = { id: 'md-edit', diagramType: DiagramType.Mermaid, mermaidCode: 'flowchart TD\nA-->B', title: 'Doc', isNew: false } as any;
    const wrapper = mount(Header, { global: { plugins: [store] } });
    await flushPromises();
    const tab = wrapper.get('[role="tab"][aria-label="Markdown"]');
    await tab.trigger('click');
    expect(store.state.diagram.markdownCode).toContain('```mermaid');
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('markdown_seeded_from_mermaid', expect.objectContaining({ macro_type: 'markdown' }));
    store.commit('updateDiagramType', DiagramType.Mermaid);
    await wrapper.vm.$nextTick();
    EventBus.$emit('draft-restore', { scope: 'edit:md-edit', draft: { code: '# Recovered', title: 'Recovered', diagramType: 'markdown', buffers: { mermaid: 'flowchart TD\nA-->B', markdown: '# Recovered', sequence: 'Saved sequence buffer' } } });
    await wrapper.vm.$nextTick();
    expect(store.state.diagram.diagramType).toBe(DiagramType.Markdown);
    expect(store.state.diagram.markdownCode).toBe('# Recovered');
    expect(store.state.diagram.code).toBe('Saved sequence buffer');
    expect((wrapper.vm as any).currentDraft().buffers.markdown).toBe('# Recovered');
    const draft = (wrapper.vm as any).currentDraft();
    expect((wrapper.vm as any).draftDiffers(draft)).toBe(false);
    draft.buffers.mermaid = 'Unpublished inactive buffer';
    expect((wrapper.vm as any).draftDiffers(draft)).toBe(true);
    expect(store.state.diagram.mermaidCode).toBe('flowchart TD\nA-->B');
    expect(wrapper.find('[data-testid="ai-chat-toggle"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// A create that Confluence refuses with the transient-access shape is retried
// automatically by forgeIndex.ts (saveWithTransientRetry). While it waits the
// Publish button must say so, keep its spinner and stay disabled past the
// 20 s safety net, or a second click would start a parallel save.
describe('Header — automatic save retry', () => {
  afterEach(() => vi.useRealTimers())

  it('shows the retry attempt on the Publish button and keeps it busy until the outcome', async () => {
    vi.useFakeTimers()
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.isNew = false
    store.state.diagram.title = 'Retry test'
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await flushPromises()

    ;(wrapper.vm as any).startSaving()
    EventBus.$emit('save-retrying', { attempt: 1, maxAttempts: 3, delayMs: 15000 })
    await wrapper.vm.$nextTick()

    const button = wrapper.get('button[aria-label="Publish"]')
    expect(button.text()).toContain('Retrying… (1/3)')
    expect(button.attributes('aria-busy')).toBe('true')

    // The plain 20 s safety net must not release the button mid-retry.
    vi.advanceTimersByTime(25000)
    await wrapper.vm.$nextTick()
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.text()).toContain('Retrying… (1/3)')

    EventBus.$emit('save-error', new Error('still failing'))
    await wrapper.vm.$nextTick()
    expect(button.text()).toBe('Publish')
    expect(button.attributes('aria-busy')).toBe('false')
  })
})

// After the automatic retries give up (forgeIndex.ts emits
// 'save-failed-transient'), the header writes the draft FIRST and only then
// shows the sticky notice, which may claim the draft only when that write
// succeeded. No Try again: Publish is the manual retry. Figma: Conf App
// 03.07 (803-349), frame B.
describe('Header — transient save failure notice', () => {
  afterEach(() => {
    dismissTransientSaveFailureNotice()
    document.body.querySelectorAll('[data-testid="save-failure-notice"]').forEach((n) => n.remove())
  })

  async function mountWithCode(code: string, id = '') {
    store.commit('updateDiagramType', DiagramType.Mermaid)
    store.state.diagram.id = id
    store.state.diagram.isNew = false
    store.state.diagram.title = 'Order flow'
    store.state.diagram.mermaidCode = code
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await flushPromises()
    return wrapper
  }

  it('flushes the current code to the draft, then shows the sticky notice with Copy code', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(true)
    const wrapper = await mountWithCode('sequenceDiagram\n  A->>B: kept')
    ;(wrapper.vm as any).startSaving()
    EventBus.$emit('save-failed-transient')
    await wrapper.vm.$nextTick()

    expect(flushDraftForSaveFailure).toHaveBeenCalledTimes(1)
    const [scope, draft] = vi.mocked(flushDraftForSaveFailure).mock.calls[0] as any[]
    expect(scope).toBe((wrapper.vm as any)._draftScope)
    expect(draft.code).toBe('sequenceDiagram\n  A->>B: kept')
    expect(draft.title).toBe('Order flow')

    const notice = document.querySelector('[data-testid="save-failure-notice"]')!
    expect(notice.textContent).toContain('Your diagram is not lost. Choose "Save draft and close", then come back later and add a Mermaid, PlantUML or ZenUML diagram on this page. We will offer to restore it.')
    const labels = [...notice.querySelectorAll('button')].map((b) => b.textContent)
    expect(labels).toEqual(['Save draft and close', 'Copy code', 'Keep editing'])
    // The Publish button is released: it is the manual retry.
    expect(wrapper.get('button[aria-label="Publish"]').attributes('aria-busy')).toBe('false')
  })

  it('uses the edit wording for a saved diagram', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(true)
    const wrapper = await mountWithCode('graph TD; A-->B', '12345')
    EventBus.$emit('save-failed-transient')
    await wrapper.vm.$nextTick()
    expect(document.querySelector('[data-testid="save-failure-notice"]')!.textContent)
      .toContain('Your changes are not lost. Choose "Save draft and close", then come back later and open this diagram. We will offer to restore them.')
    store.state.diagram.id = ''
  })

  it('does not claim a draft when the write failed', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(false)
    const wrapper = await mountWithCode('graph TD; A-->B')
    EventBus.$emit('save-failed-transient')
    await wrapper.vm.$nextTick()
    const notice = document.querySelector('[data-testid="save-failure-notice"]')!
    expect(notice.textContent).not.toMatch(/not lost|restore/i)
    expect(notice.textContent).toContain('Copy your code before you close this editor.')
  })

  it('Save draft and close writes the draft again, then closes the editor', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(true)
    const close = vi.fn()
    const spy = vi.spyOn(forgeGlobalModule, 'getView').mockResolvedValue({ close } as any)
    try {
      const wrapper = await mountWithCode('graph TD; A-->B; B-->C')
      EventBus.$emit('save-failed-transient')
      await wrapper.vm.$nextTick()
      const btn = [...document.querySelectorAll('[data-testid="save-failure-notice"] button')]
        .find((b) => b.textContent === 'Save draft and close') as HTMLButtonElement
      btn.click()
      await flushPromises()
      expect(flushDraftForSaveFailure).toHaveBeenCalledTimes(2)
      expect((vi.mocked(flushDraftForSaveFailure).mock.calls[1] as any[])[1].code).toBe('graph TD; A-->B; B-->C')
      expect(close).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })

  it('Save draft and close does not close when the draft write fails', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValueOnce(true).mockReturnValue(false)
    const close = vi.fn()
    const spy = vi.spyOn(forgeGlobalModule, 'getView').mockResolvedValue({ close } as any)
    try {
      const wrapper = await mountWithCode('graph TD; A-->B')
      EventBus.$emit('save-failed-transient')
      await wrapper.vm.$nextTick()
      const btn = [...document.querySelectorAll('[data-testid="save-failure-notice"] button')]
        .find((b) => b.textContent === 'Save draft and close') as HTMLButtonElement
      btn.click()
      await flushPromises()
      expect(close).not.toHaveBeenCalled()
      expect(document.querySelector('[data-testid="save-failure-notice"]')).not.toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('repeated failures keep one notice; Publish starts one save and closes the notice', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(true)
    const wrapper = await mountWithCode('graph TD; A-->B')
    const saves = vi.fn()
    EventBus.$on('save', saves)
    try {
      EventBus.$emit('save-failed-transient')
      EventBus.$emit('save-failed-transient')
      await wrapper.vm.$nextTick()
      expect(document.querySelectorAll('[data-testid="save-failure-notice"]')).toHaveLength(1)

      const publish = wrapper.get('button[aria-label="Publish"]')
      await publish.trigger('click')
      await publish.trigger('click')
      await publish.trigger('click')
      expect(saves).toHaveBeenCalledTimes(1)
      expect(document.querySelectorAll('[data-testid="save-failure-notice"]')).toHaveLength(0)
    } finally {
      EventBus.$off('save', saves)
    }
  })
})
