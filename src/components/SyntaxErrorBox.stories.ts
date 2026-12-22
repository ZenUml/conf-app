import { setup, type Meta, type StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { onBeforeUnmount, onUnmounted, watchPostEffect, type App } from 'vue'
import Editor from './Editor/Editor.vue'
import SyntaxErrorBox from './SyntaxErrorBox.vue'
import { AI_REPAIR_ARM_DELAY_MS } from './aiRepairArming'
import RepairPreview from '@/features/autoRepair/RepairPreview.vue'
import { useErrorBarPreference } from '@/features/autoRepair/preferences'
import { getRepairSession } from '@/features/autoRepair/session'
import { Diagram, DiagramType } from '@/model/Diagram/Diagram'
import forgeGlobal from '@/model/globals/forgeGlobal'
import store from '@/model/store2'
import { stubResponses } from '@/stubs/forge-bridge'

setup((app: App) => { app.use(store) })

const original = `sequenceDiagram
    participant User
    participant API
    participant Database

    User->>API: Place order
    API->>Database Save order
    Database-->>API: Order saved
    API-->>User: Order confirmed

    Note over User,Database: Order processing`

const fixMissingColon = (code: string) => code.replaceAll('Database Save order', 'Database: Save order')
const fixed = fixMissingColon(original)
const error = "Parse error on line 7:\nExpected ':' after Database."
const longError = [
  error,
  '    API->>Database Save order',
  '                  ^',
  "Expecting 'TXT', got 'NEWLINE'.",
  'A Mermaid message needs a colon between the receiving participant and the message text.',
  'Check the participant name, the arrow and the message on this line.',
  'The preceding message was User->>API: Place order.',
  'The following message is Database-->>API: Order saved.',
].join('\n')

type Scenario = 'empty' | 'idle' | 'long' | 'minimized' | 'checking' | 'ready' | 'failed' | 'applied' | 'sequence' | 'longDiff'

function editorFixture(scenario: Scenario) {
  const sequence = scenario === 'sequence'
  const gap = Array.from({ length: 30 }, (_, i) => '    %% processing step ' + (i + 1)).join('\n')
  const source = scenario === 'longDiff' ? [original, gap, '    API->>Database Save order', gap, '    API->>Database Save order'].join('\n')
    : sequence ? 'A->B.request() {\n    B->C.save()' : original
  const repaired = sequence ? source + '\n}' : fixMissingColon(source)
  const diagramType = sequence ? DiagramType.Sequence : DiagramType.Mermaid
  return {
    components: { Editor, RepairPreview },
    setup() {
      const previousState = store.state
      const previousForge = {
        isForge: forgeGlobal.isForge,
        forgeContext: forgeGlobal.forgeContext,
        zenumlRemoteBaseUrl: forgeGlobal.zenumlRemoteBaseUrl,
      }
      const previousResponses = stubResponses.remote
      const previousFlag = localStorage.getItem('mockAiRepairEnabled')
      const preference = useErrorBarPreference()
      const wasMinimized = preference.minimized.value

      preference.setMinimized(scenario === 'minimized')
      localStorage.setItem('mockAiRepairEnabled', 'true')
      forgeGlobal.isForge = false
      forgeGlobal.zenumlRemoteBaseUrl = 'https://storybook.example.com'
      forgeGlobal.forgeContext = { extension: { modal: { macroMode: 'editor' } } }
      store.replaceState({
        ...previousState,
        diagram: {
          ...new Diagram(),
          diagramType,
          ...(sequence && { code: source }),
          title: 'Order processing',
          mermaidCode: scenario === 'longDiff' ? source : scenario === 'empty' ? fixed : original,
        },
        error: null,
      })

      const session = getRepairSession(store)
      // Editor clears stale errors on every edit and validates again asynchronously.
      // Keep the selected diagnostic only for this exact source, including Undo.
      const message = sequence ? "Sequence syntax error: at line 2, column 15: missing '}' at '<EOF>'"
        : scenario === 'long' ? longError : error
      watchPostEffect(() => {
        if (session.code.value === source && store.state.error !== message) store.commit('updateError', message)
      })

      // Only the Forge job is stubbed. The session still takes its own snapshot,
      // validates the Mermaid result, renders it, and owns Apply and Undo.
      let attempt = 0
      let polls = 0
      stubResponses.remote = [
        {
          match: '/diagramly/fix-diagram',
          get body() {
            polls = 0
            return { jobId: 'storybook-repair-' + ++attempt }
          },
        },
        {
          match: '/diagramly/job-status',
          get body() {
            if (scenario === 'failed' && attempt === 1) return { status: 'FAILED' }
            // Manual runs remain cancellable for two polling intervals.
            if ((scenario === 'idle' || attempt > 1) && polls++ < 2) return { status: 'PROCESSING' }
            return { status: 'COMPLETED', output: { diagramCode: sequence ? repaired : fixMissingColon(session.state.original) } }
          },
        },
      ]

      if (scenario === 'checking') {
        // Hold the first successful render acknowledgement long enough to
        // inspect Checking and use Cancel. Later attempts run at normal speed.
        const previewReady = session.previewReady
        let timer: ReturnType<typeof setTimeout> | undefined
        session.previewReady = id => {
          session.previewReady = previewReady
          timer = setTimeout(() => previewReady(id), 10_000)
        }
        onBeforeUnmount(() => {
          clearTimeout(timer)
          session.previewReady = previewReady
        })
      }

      onUnmounted(() => {
        stubResponses.remote = previousResponses
        Object.assign(forgeGlobal, previousForge)
        store.replaceState(previousState)
        preference.setMinimized(wasMinimized)
        if (previousFlag === null) localStorage.removeItem('mockAiRepairEnabled')
        else localStorage.setItem('mockAiRepairEnabled', previousFlag)
      })
      return { lastValidCode: repaired, diagramType }
    },
    template: `
      <div class="flex h-screen flex-col overflow-hidden bg-white">
        <div class="flex min-h-0 flex-1">
          <div style="width:37%; background:#282a36"><Editor /></div>
          <div class="relative min-w-0 flex-1" data-testid="current-diagram">
            <RepairPreview :code="lastValidCode" :type="diagramType" />
          </div>
        </div>
        <div id="syntax-error-box" class="sticky bottom-0 z-[1000] shrink-0 bg-white"><story /></div>
      </div>`,
  }
}

const meta: Meta<typeof SyntaxErrorBox> = {
  title: 'Editor/Diagram/SyntaxErrorBox',
  component: SyntaxErrorBox,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The editor keeps its last valid diagram while AI Repair checks a missing colon on line 7. ' +
          'Ready keeps the thumbnail visible until dismissed. Hover over Preview to see it again, ' +
          'click Preview for the full diagram, or use View changes to inspect the diff.',
      },
    },
  },
}
export default meta

type Story = StoryObj<typeof SyntaxErrorBox>
const renderTimeout = { timeout: 15_000 }

async function requestFix(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const button = await canvas.findByTestId('ai-repair-button', {}, { timeout: AI_REPAIR_ARM_DELAY_MS + 3000 })
  await userEvent.click(button)
  return canvas
}

export const Empty: Story = {
  decorators: [() => editorFixture('empty')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvas.getByTestId('current-diagram')).toHaveTextContent('Order confirmed'), renderTimeout)
    await expect(canvas.queryByTestId('syntax-error-details')).toBeNull()
    await expect(canvas.queryByRole('button', { name: 'Show error details' })).toBeNull()
  },
}

/** Start a repair manually to see the progress indicator and Cancel. */
export const SingleError: Story = {
  decorators: [() => editorFixture('idle')],
  play: async ({ canvasElement }) => {
    const summary = await within(canvasElement).findByTestId('error-summary')
    await expect(summary).toHaveTextContent(/Syntax error.*Line 7/)
    await expect(summary).toHaveTextContent("Expected ':' after Database.")
    await expect(summary).toHaveAttribute('aria-expanded', 'false')
  },
}

export const MultiLineError: Story = {
  decorators: [() => editorFixture('long')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const summary = await canvas.findByTestId('error-summary')
    await userEvent.click(summary)
    await expect(summary).toHaveAttribute('aria-expanded', 'true')
    await expect(await canvas.findByText(/The following message is/)).toBeVisible()
  },
}

export const Minimized: Story = {
  decorators: [() => editorFixture('minimized')],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Show error details' })).toBeVisible()
    await expect(canvas.queryByTestId('syntax-error-details')).toBeNull()
  },
}

export const Checking: Story = {
  decorators: [() => editorFixture('checking')],
  play: async ({ canvasElement }) => {
    const canvas = await requestFix(canvasElement)
    await waitFor(() => expect(canvas.getByTestId('repair-status')).toHaveTextContent('Checking fix'), renderTimeout)
    await expect(canvas.getByRole('button', { name: 'Cancel' })).toBeVisible()
  },
}

export const Ready: Story = {
  decorators: [() => editorFixture('ready')],
  play: async ({ canvasElement }) => {
    const canvas = await requestFix(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Apply fix' }, renderTimeout)).toBeEnabled()
    await expect(canvas.getByRole('button', { name: 'View changes' })).toBeVisible()
    await expect(await within(canvasElement.ownerDocument.body).findByTestId('repair-thumbnail')).toBeVisible()
    await expect(canvas.getByTestId('current-diagram')).toHaveTextContent('Order confirmed')
    await expect(store.state.diagram.mermaidCode).toBe(original)
  },
}

export const PreviewDialog: Story = {
  decorators: [() => editorFixture('ready')],
  play: async ({ canvasElement }) => {
    const canvas = await requestFix(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    const preview = await canvas.findByRole('button', { name: 'Preview' }, renderTimeout)
    await userEvent.click(canvas.getByRole('button', { name: 'Close preview' }))
    await userEvent.hover(preview)
    await expect(await canvas.findByTestId('repair-thumbnail')).toBeVisible()
    await userEvent.unhover(preview)
    await waitFor(() => expect(canvas.queryByTestId('repair-thumbnail')).toBeNull())
    await userEvent.click(preview)
    await expect(await page.findByRole('dialog', { name: 'AI Repair preview' })).toBeVisible()
    await expect(canvas.queryByTestId('repair-thumbnail')).toBeNull()
  },
}

export const LongRepairDiff: Story = {
  decorators: [() => editorFixture('longDiff')],
  play: async ({ canvasElement }) => {
    const canvas = await requestFix(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'View changes' }, renderTimeout))
    const review = within(await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Review changes' }))
    const map = within(await review.findByRole('group', { name: 'Change map' }))
    await expect(map.getByRole('button', { name: 'Scroll through changes' })).toBeVisible()
    await userEvent.click(map.getByRole('button', { name: 'Line 42 · Modified' }))
    await expect(review.getByRole('navigation', { name: 'Changed sections' })).toHaveTextContent('2 / 3')
    const left = review.getByTestId('code-diff-left-pane')
    const right = review.getByTestId('code-diff-right-pane')
    await expect(right.scrollTop).toBeGreaterThan(0)
    await expect(left.scrollTop).toBe(right.scrollTop)
  },
}

/** Retry requests another fix. Dismiss keeps the current error and restores AI Repair. */
export const Failed: Story = {
  decorators: [() => editorFixture('failed')],
  play: async ({ canvasElement }) => {
    const canvas = await requestFix(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Retry' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Dismiss' })).toBeVisible()
    await expect(canvas.queryByTestId('repair-thumbnail')).toBeNull()
  },
}

export const DismissMinimizedFailure: Story = {
  decorators: [() => editorFixture('failed')],
  play: async ({ canvasElement }) => {
    const canvas = await requestFix(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Minimize error bar' }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Dismiss' }, renderTimeout))
    const restore = canvas.getByRole('button', { name: 'Show error details' })
    await expect(restore).toHaveFocus()
    await expect(canvas.queryByRole('button', { name: 'Retry' })).toBeNull()
    await expect(canvas.queryByRole('button', { name: 'AI Repair' })).toBeNull()
    await userEvent.click(restore)
    await expect(canvas.getByRole('button', { name: 'AI Repair' })).toBeVisible()
    await expect(store.state.diagram.mermaidCode).toBe(original)
  },
}

export const SequenceReady: Story = {
  decorators: [() => editorFixture('sequence')],
  play: async ({ canvasElement }) => {
    const canvas = await requestFix(canvasElement)
    const thumbnail = await canvas.findByTestId('repair-thumbnail', {}, renderTimeout)
    await expect(canvas.getByTestId('error-summary')).toHaveTextContent("missing '}'")
    await expect(thumbnail).toHaveTextContent('save()')
  },
}

export const Applied: Story = {
  decorators: [() => editorFixture('applied')],
  play: async ({ canvasElement }) => {
    const canvas = await requestFix(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Apply fix' }, renderTimeout))
    await expect(await canvas.findByRole('button', { name: 'Undo fix' }, renderTimeout)).toBeVisible()
    await expect(store.state.diagram.mermaidCode).toBe(fixed)
  },
}
