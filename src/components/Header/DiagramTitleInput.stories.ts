import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import DiagramTitleInput from './DiagramTitleInput.vue'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { useAutoTitle } from '@/composables/useAutoTitle'
import store from '@/model/store2'
import { DiagramType } from '@/model/Diagram/Diagram'
import EventBus from '@/EventBus'
import Example from '@/utils/sequence/Example'

type Story = StoryObj<typeof DiagramTitleInput>

const SAMPLE_CODE = `
Client->Server: submitPayment()
Server->DB: insert(payment)
DB-->Server: ok
Server-->Client: receipt
`.trim()

let _restoreFetch: (() => void) | null = null

function clearFetchMock() {
  _restoreFetch?.()
  _restoreFetch = null
}

function mockFetch(title: string, delayMs = 0, ok = true) {
  clearFetchMock()
  const original = window.fetch
  window.fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).includes('ai-generate-title')) {
      if (delayMs > 0) await new Promise<void>((r) => setTimeout(r, delayMs))
      return { ok, text: async () => (ok ? title : title) } as Response
    }
    return original(url, init)
  }
  _restoreFetch = () => {
    window.fetch = original
  }
}

function setupForge() {
  forgeGlobal.isForge = false
  forgeGlobal.zenumlRemoteBaseUrl = 'https://storybook.example.com'
}

function setupStore({
  code = '',
  title = '',
  diagramType = DiagramType.Sequence,
}: { code?: string; title?: string; diagramType?: DiagramType } = {}) {
  store.dispatch('updateDiagramType', diagramType)
  store.dispatch('updateCode2', code)
  store.dispatch('updateTitle', title)
}

const meta: Meta<typeof DiagramTitleInput> = {
  title: 'Editor/Diagram/DiagramTitleInput',
  component: DiagramTitleInput,
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          'Title input for the diagram editor header. The spark button generates a title from the diagram code.',
      },
    },
  },
  decorators: [
    () => {
      clearFetchMock()
      setupForge()
      ;(useAutoTitle as any).__resetForTests?.()
      return {
        template: '<div class="p-4 bg-white w-full max-w-lg"><story /></div>',
      }
    },
  ],
}

export default meta

/** Empty editor: no title, no code. The spark button is always available (the ai-title rollout flag is gone), but auto-generate does not fire without code. */
export const Default: Story = {
  decorators: [
    () => {
      setupStore()
      return { template: '<story />' }
    },
  ],
}

/** Spark clicked while fetch is pending — button is disabled and spark pulses. */
export const Generating: Story = {
  decorators: [
    () => {
      setupStore({ code: SAMPLE_CODE })
      mockFetch('Payment Flow Sequence', 60_000)
      return { template: '<story />' }
    },
  ],
  play: async () => {
    const body = within(document.body)
    const sparkBtn = await body.findByTitle('Generate title with AI')
    await userEvent.click(sparkBtn)
    await waitFor(() => expect(sparkBtn).toBeDisabled())
  },
}

/** Fetch returns immediately — typewriter animation finishes and dismiss button appears. */
export const Suggested: Story = {
  decorators: [
    () => {
      setupStore({ code: SAMPLE_CODE })
      mockFetch('Payment Flow Sequence', 0)
      return { template: '<story />' }
    },
  ],
  play: async () => {
    const body = within(document.body)
    const sparkBtn = await body.findByTitle('Generate title with AI')
    await userEvent.click(sparkBtn)
    // 22 chars × 40 ms/char ≈ 880 ms; allow up to 3 s for CI
    await waitFor(
      () => {
        const input = body.getByPlaceholderText('Untitled diagram')
        expect(input).toHaveValue('Payment Flow Sequence')
      },
      { timeout: 3000 },
    )
    await expect(body.getByTitle('Dismiss suggested title')).toBeVisible()
  },
}

/** A title saved before PR #1053 can be model refusal text. On open the field is emptied, and auto-title fills it from the code. */
export const SavedRefusalTitle: Story = {
  decorators: [
    () => {
      setupStore({ code: SAMPLE_CODE, title: 'Please provide the DSL that describes your flowchart and I will suggest a tit' })
      mockFetch('Payment Flow Sequence', 0)
      return { template: '<story />' }
    },
  ],
  play: async () => {
    const body = within(document.body)
    // 1.5 s debounce + 22 chars × 40 ms typewriter; allow up to 6 s for CI
    await waitFor(
      () => expect(body.getByPlaceholderText('Untitled diagram')).toHaveValue('Payment Flow Sequence'),
      { timeout: 6000 },
    )
  },
}

/** A new diagram opens on sample code and is named after it. Replacing the sample replaces that title. */
export const SampleTitleReplaced: Story = {
  decorators: [
    () => {
      setupStore({ code: Example.Sequence })
      mockFetch('Order Creation Flow', 0)
      return { template: '<story />' }
    },
  ],
  play: async () => {
    const input = await within(document.body).findByPlaceholderText('Untitled diagram')
    await waitFor(() => expect(input).toHaveValue('Order Creation Flow'), { timeout: 6000 })
    mockFetch('Payment Flow Sequence', 0)
    store.dispatch('updateCode2', SAMPLE_CODE)
    await waitFor(() => expect(input).toHaveValue('Payment Flow Sequence'), { timeout: 6000 })
  },
}

/** The flash-title-error event (a save attempted with an empty title) turns the field red — red border, red-tinted background and red text — until the next edit. */
export const TitleError: Story = {
  decorators: [
    () => {
      setupStore({ title: 'My Diagram' })
      return { template: '<story />' }
    },
  ],
  play: async () => {
    EventBus.$emit('flash-title-error')
  },
}
