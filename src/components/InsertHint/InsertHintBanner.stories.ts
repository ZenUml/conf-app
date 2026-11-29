import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import InsertHintBanner from './InsertHintBanner.vue'

type Story = StoryObj<typeof InsertHintBanner>

const meta: Meta<typeof InsertHintBanner> = {
  title: 'Page banner/InsertHintBanner',
  component: InsertHintBanner,
  tags: ['autodocs'],
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          'H.1 insert hint v2. A mock editor types the slash command, picks the macro and shows ' +
          'the chip; then the preview builds. Each tab plays 4 s (typing 0 to 1.8 s, build 1.8 to ' +
          '4 s). Tabs rotate once: Mermaid, draw.io, Swagger, back to Mermaid at rest. Hover over the ' +
          'banner pauses; a click plays that tab once and stops the rotation; Arrow keys show the ' +
          'rest state. With reduced motion the rest state shows at once. The component emits shown, ' +
          'tab-change (source auto, click or keyboard), replay and dismiss; it sends no analytics itself.',
      },
    },
  },
  args: {
    onShown: fn(),
    'onTab-change': fn(),
    onReplay: fn(),
    onDismiss: fn(),
  },
}

export default meta

/** Live: types and builds each tab for 4 s, rotates once, then rests on Mermaid. */
export const AutoRotate: Story = {}

/** B1: Mermaid at rest (no rotation). */
export const Mermaid: Story = {
  args: { autoRotate: false, initialTab: 'mermaid' },
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByRole('tab', { name: /Mermaid/ })).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByTestId('insert-hint-chip')).toHaveTextContent('Mermaid')
  },
}

/** B2: draw.io at rest. */
export const Drawio: Story = {
  args: { autoRotate: false, initialTab: 'drawio' },
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByRole('tab', { name: /draw\.io/ })).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByTestId('insert-hint-chip')).toHaveTextContent('draw.io')
    await expect(canvas.getByText('Cloud')).toBeInTheDocument()
  },
}

/** B3: Swagger at rest. */
export const Swagger: Story = {
  args: { autoRotate: false, initialTab: 'swagger' },
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByRole('tab', { name: /Swagger/ })).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByTestId('insert-hint-chip')).toHaveTextContent('Swagger')
  },
}

/** Click a tab: it plays once, rotation stops and the source is "click". */
export const ClickStopsRotation: Story = {
  play: async ({ args }) => {
    const canvas = within(document.body)
    await userEvent.click(await canvas.findByRole('tab', { name: /Swagger/ }))
    await expect(args['onTab-change']).toHaveBeenLastCalledWith({ tab: 'swagger', source: 'click' })
    // The clicked tab plays its typing from the start.
    await expect(canvas.getByTestId('insert-hint-editor')).toBeInTheDocument()
  },
}

/** B4: keyboard focus on the tab list; Arrow Down moves the selection. */
export const KeyboardFocus: Story = {
  args: { autoRotate: false },
  play: async ({ args }) => {
    const canvas = within(document.body)
    const first = await canvas.findByRole('tab', { name: /Mermaid/ })
    first.focus()
    await userEvent.keyboard('{ArrowDown}')
    await expect(canvas.getByRole('tab', { name: /draw\.io/ })).toHaveFocus()
    await expect(args['onTab-change']).toHaveBeenLastCalledWith({ tab: 'drawio', source: 'keyboard' })
  },
}

/** prefers-reduced-motion: rest state (chip, full preview), no rotation, full bar. */
export const ReducedMotion: Story = {
  args: { reducedMotion: true },
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByRole('tab', { name: /Mermaid/ })).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByTestId('insert-hint-progress')).toHaveStyle({ width: '100%' })
  },
}
