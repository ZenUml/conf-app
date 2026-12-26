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
  return { ...actual, isAiChatEnabled: vi.fn().mockResolvedValue(true), isLocalFirstSyncEnabled: vi.fn().mockResolvedValue(false) }
})
vi.mock('@/utils/draftStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/draftStore')>()
  return { ...actual, flushDraftForSaveFailure: vi.fn(() => true), onDraftWriteFailed: vi.fn(actual.onDraftWriteFailed) }
})
import {trackAnalyticsEvent} from '@/utils/analytics/trackAnalyticsEvent'
import {flushDraftForSaveFailure, onDraftWriteFailed} from '@/utils/draftStore'
import {dismissSaveFailureNotice} from '@/utils/saveFailureNotice'
import {resetSyncFailedLine, SYNC_FAILED_LINE} from '@/utils/syncFailedLine'
import {isAiChatEnabled, isLocalFirstSyncEnabled} from '@/apis/aiTitleFeatureFlag'
import {markStarterGalleryAutoOpened} from '@/utils/starterGallery/autoOpenMarker'

enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.mocked(isAiChatEnabled).mockResolvedValue(true)
  vi.mocked(trackAnalyticsEvent).mockClear()
  // The store is shared: a test that left a new diagram behind would make the
  // next mount pick the type. Tests about a new diagram set these themselves.
  store.state.diagram.isNew = false
  store.state.diagram.typeRequested = false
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

  // F04 (ADR-0013 E2): the publish block is visible when the editor opens,
  // not only on Publish hover, and it says the changes stay in this browser.
  describe('the publish block note', () => {
    afterEach(() => { store.commit('setPublishBlock', null) })

    it('shows the block reason as a quiet line without hovering Publish', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      store.commit('setPublishBlock', 'cross-page')
      const wrapper = mount(Header, { global: { plugins: [store] } })
      await flushPromises()

      const note = wrapper.get('[data-testid="publish-block-note"]')
      expect(note.attributes('role')).toBe('status')
      expect(note.text()).toContain('This diagram lives on another page.')
      expect(note.text()).toContain('Your changes are kept in this browser.')
    })

    it('shows no note when Publish is not blocked', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mount(Header, { global: { plugins: [store] } })
      await flushPromises()
      expect(wrapper.find('[data-testid="publish-block-note"]').exists()).toBe(false)
    })
  })

  describe('the remembered diagram type', () => {
    function mountWith(diagram: Record<string, unknown>) {
      store.state.diagram = { ...store.state.diagram, ...diagram } as any;
      return mount(Header, { global: { plugins: [store] } });
    }

    // Every marker and preference: earlier tests leave starter markers behind,
    // and a Sequence one decides the type of a new diagram.
    beforeEach(() => localStorage.clear());
    afterEach(() => localStorage.clear());

    it('opens in Mermaid when nothing is remembered', () => {
      mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
      expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
      // A default is not a choice: it must not become the remembered type.
      expect(localStorage.getItem('zenuml-preferred-diagram-type')).toBeNull();
    });

    it.each([DiagramType.Sequence, DiagramType.Mermaid, DiagramType.PlantUml, DiagramType.Markdown])('opens in the remembered %s', (type) => {
      localStorage.setItem('zenuml-preferred-diagram-type', type);
      mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
      expect(store.state.diagram.diagramType).toBe(type);
    });

    it('opens a new diagram in PlantUML after its tab was chosen', async () => {
      const first = mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
      await first.get('[role="tab"][aria-label="PlantUML"]').trigger('click');
      first.unmount();
      mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
      expect(store.state.diagram.diagramType).toBe(DiagramType.PlantUml);
    });

    it.each(['', 'nonsense', 'SEQUENCE', 'graph', 'OpenAPI', 'unknown', '{"type":'])('opens in Mermaid when the remembered value is %j', (value) => {
      localStorage.setItem('zenuml-preferred-diagram-type', value);
      markStarterGalleryAutoOpened('site-1', DiagramType.Sequence);
      mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
      expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
    });

    it('keeps Sequence for a user whose only trace is the Sequence starter marker', () => {
      markStarterGalleryAutoOpened('site-1', DiagramType.Sequence);
      mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
      expect(store.state.diagram.diagramType).toBe(DiagramType.Sequence);
    });

    it('opens in Mermaid once the starter window was shown for Mermaid too', () => {
      // A new user opens in Mermaid by default, then asks for a Sequence diagram
      // once through the picker: that request must not become the new default.
      markStarterGalleryAutoOpened('site-1', DiagramType.Mermaid);
      markStarterGalleryAutoOpened('site-1', DiagramType.Sequence);
      mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
      expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
    });

    it('prefers the remembered type over the Sequence starter marker', () => {
      markStarterGalleryAutoOpened('site-1', DiagramType.Sequence);
      localStorage.setItem('zenuml-preferred-diagram-type', DiagramType.PlantUml);
      mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
      expect(store.state.diagram.diagramType).toBe(DiagramType.PlantUml);
    });

    it.each([DiagramType.Sequence, DiagramType.PlantUml, DiagramType.Markdown])('keeps the saved %s type of an existing diagram', (type) => {
      localStorage.setItem('zenuml-preferred-diagram-type', DiagramType.Mermaid);
      mountWith({ id: 'cc-1', isNew: false, typeRequested: false, diagramType: type });
      expect(store.state.diagram.diagramType).toBe(type);
    });

    it('keeps the type of a saved diagram whose stored body still says isNew', () => {
      // The byline activation (ActivationPrepared.ts) and the title draft
      // (addDraft.ts) store isNew: true in the custom content.
      mountWith({ id: 'cc-1', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
      expect(store.state.diagram.diagramType).toBe(DiagramType.Sequence);
    });

    it('still applies to a new diagram nobody asked a type for', async () => {
      localStorage.setItem('zenuml-preferred-diagram-type', DiagramType.Mermaid);
      const w = mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });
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
      mountWith({ id: '', isNew: true, typeRequested: false, diagramType: DiagramType.Sequence });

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
        expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
        await flushPromises();

        // The draft-restore handler is registered at the end of mounted().
        EventBus.$emit('draft-restore', { scope: 'new:diagram', draft: { code: 'Restored->Me: hi', title: 'Restored', diagramType: 'sequence', buffers: {}, savedAt: 0 } });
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
      const w = mountWith({ id: '', isNew: true, typeRequested: true, diagramType: DiagramType.Mermaid });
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
    store.state.diagram.typeRequested = false
    store.state.diagram.code = Example.Sequence
    store.state.diagram.mermaidCode = Example.Mermaid
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await wrapper.vm.$nextTick()
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid="template-gallery"]').exists()).toBe(true)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('editor_starter_shown', expect.objectContaining({
      macro_type: DiagramType.Mermaid,
      trigger: 'auto_first_open',
    }))
    wrapper.unmount()

    // The window's own marker must not change what the next new diagram opens in.
    const second = mount(Header, { global: { plugins: [store] } })
    await flushPromises()
    expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid)
    expect(second.find('[data-testid="template-gallery"]').exists()).toBe(false)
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
    EventBus.$emit('draft-restore', { scope: 'edit:md-edit', draft: { code: '# Recovered', title: 'Recovered', diagramType: 'markdown', buffers: { mermaid: 'flowchart TD\nA-->B', markdown: '# Recovered', sequence: 'Saved sequence buffer' }, savedAt: 0 } });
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


// Release 2 (owner 2026-12-05): forgeIndex.ts retries the transient-access
// create failure silently. The Publish button keeps its normal "Publishing…"
// state through the pauses, and the 20 s safety net must not release it
// mid-retry (a second click would start a parallel save).
describe('Header — silent automatic save retry', () => {
  afterEach(() => vi.useRealTimers())

  it('keeps "Publishing…" and stays busy through a retry pause, with no retry count', async () => {
    vi.useFakeTimers()
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.isNew = false
    store.state.diagram.title = 'Retry test'
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await flushPromises()

    ;(wrapper.vm as any).startSaving()
    EventBus.$emit('save-retrying', { attempt: 1, maxAttempts: 3, delayMs: 8000 })
    await wrapper.vm.$nextTick()
    const button = wrapper.get('button[aria-label="Publish"]')
    expect(button.text()).toBe('Publishing…')

    vi.advanceTimersByTime(25000)
    await wrapper.vm.$nextTick()
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.text()).toBe('Publishing…')
    expect(wrapper.text()).not.toMatch(/Retrying/)

    EventBus.$emit('save-error', new Error('still failing'))
    await wrapper.vm.$nextTick()
    expect(button.text()).toBe('Publish')
  })
})

// When the retries give up, the editor stays open and shows one neutral line,
// only after the draft write is proven.
describe('Header — save failed after the retries', () => {
  afterEach(() => {
    resetSyncFailedLine()
    document.body.querySelectorAll('[data-testid="toast"]').forEach((n) => n.remove())
  })

  async function mountWithCode(code: string) {
    store.commit('updateDiagramType', DiagramType.Mermaid)
    store.state.diagram.id = ''
    store.state.diagram.isNew = false
    store.state.diagram.title = 'Order flow'
    store.state.diagram.mermaidCode = code
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await flushPromises()
    return wrapper
  }
  const toastTexts = () => [...document.querySelectorAll('[data-testid="toast"]')].map((t) => t.textContent)

  it('flushes the current code to the draft first, then shows the neutral line', async () => {
    const order: string[] = []
    vi.mocked(flushDraftForSaveFailure).mockClear().mockImplementation(() => {
      order.push(`flush:${toastTexts().length}`)
      return true
    })
    const wrapper = await mountWithCode('graph TD; A-->Kept')
    ;(wrapper.vm as any).startSaving()
    EventBus.$emit('save-failed-transient')
    await wrapper.vm.$nextTick()

    expect(order).toEqual(['flush:0'])
    const [scope, draft] = vi.mocked(flushDraftForSaveFailure).mock.calls[0] as any[]
    expect(scope).toBe((wrapper.vm as any)._draftScope)
    expect(draft.code).toBe('graph TD; A-->Kept')
    expect(toastTexts()).toEqual([SYNC_FAILED_LINE])
    expect(wrapper.get('button[aria-label="Publish"]').attributes('aria-busy')).toBe('false')
  })

  it('does not claim the changes are kept when the draft write failed', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(false)
    await mountWithCode('graph TD; A-->B')
    EventBus.$emit('save-failed-transient')
    expect(toastTexts()).toEqual(['Failed to save. Please try again.'])
  })

  it('does not stack the line on repeated failures', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(true)
    await mountWithCode('graph TD; A-->B')
    EventBus.$emit('save-failed-transient')
    EventBus.$emit('save-failed-transient')
    EventBus.$emit('save-failed-transient')
    expect(toastTexts()).toEqual([SYNC_FAILED_LINE])
  })
})

// ADR-0013 release 3 (local-first-sync-enabled ON), owner decision
// 2026-12-06: the rare failures use Figma 03.09's notice (R1, P3a, P3b)
// instead of the neutral line or a timed toast.
describe('Header — release 3 failure notices (Figma 03.09)', () => {
  beforeEach(() => {
    vi.mocked(isLocalFirstSyncEnabled).mockResolvedValue(true)
  })
  afterEach(() => {
    vi.mocked(isLocalFirstSyncEnabled).mockResolvedValue(false)
    dismissSaveFailureNotice()
    resetSyncFailedLine()
    document.body.querySelectorAll('[data-testid="toast"]').forEach((n) => n.remove())
  })

  async function mountWithCode(code: string) {
    store.commit('updateDiagramType', DiagramType.Mermaid)
    store.state.diagram.id = ''
    store.state.diagram.isNew = false
    store.state.diagram.title = 'Order flow'
    store.state.diagram.mermaidCode = code
    const wrapper = mount(Header, { global: { plugins: [store] } })
    await flushPromises()
    return wrapper
  }
  const notice = () => document.querySelector<HTMLElement>('[data-zenuml-save-failure-notice]')
  const noticeButton = (label: string) =>
    [...notice()!.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement

  it('refused at Publish: keeps the draft, shows R1, releases Publish, no neutral line', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(true)
    const wrapper = await mountWithCode('graph TD; A-->Refused')
    ;(wrapper.vm as any).startSaving()
    EventBus.$emit('save-refused')
    await wrapper.vm.$nextTick()
    expect(flushDraftForSaveFailure).toHaveBeenCalledTimes(1)
    expect(notice()?.getAttribute('data-kind')).toBe('refused')
    expect(notice()?.textContent).toContain('Copy code')
    expect(document.querySelectorAll('[data-testid="toast"]')).toHaveLength(0)
    expect(wrapper.get('button[aria-label="Publish"]').attributes('aria-busy')).toBe('false')
  })

  it('refused but the draft cannot be kept: shows P3a, never claims the changes are kept', async () => {
    vi.mocked(flushDraftForSaveFailure).mockClear().mockReturnValue(false)
    await mountWithCode('graph TD; A-->B')
    EventBus.$emit('save-refused')
    expect(notice()?.getAttribute('data-kind')).toBe('local-copy-failed')
  })

  it('no local copy at Publish: shows P3a; Publish again publishes', async () => {
    const wrapper = await mountWithCode('graph TD; A-->B')
    const saves = vi.fn()
    EventBus.$on('save', saves)
    EventBus.$emit('local-copy-failed')
    expect(notice()?.getAttribute('data-kind')).toBe('local-copy-failed')
    noticeButton('Publish again').click()
    expect(saves).toHaveBeenCalledTimes(1)
    expect(notice()).toBeNull()
    await wrapper.vm.$nextTick()
    expect(wrapper.get('button[aria-label="Publish"]').attributes('aria-busy')).toBe('true')
    EventBus.$off('save', saves)
  })

  it('typing draft not kept: shows P3b instead of the toast', async () => {
    vi.mocked(onDraftWriteFailed).mockClear()
    await mountWithCode('graph TD; A-->B')
    const listener = vi.mocked(onDraftWriteFailed).mock.calls.at(-1)?.[0]
    expect(listener).toBeTypeOf('function')
    listener!()
    expect(notice()?.getAttribute('data-kind')).toBe('draft-write-failed')
    expect(document.querySelectorAll('[data-testid="toast"]')).toHaveLength(0)
  })

  it('a new Publish removes the notice', async () => {
    const wrapper = await mountWithCode('graph TD; A-->B')
    EventBus.$emit('local-copy-failed')
    expect(notice()).not.toBeNull()
    ;(wrapper.vm as any).startSaving()
    expect(notice()).toBeNull()
  })
})
