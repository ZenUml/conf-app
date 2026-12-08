import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import InsertHintStrip from './InsertHintStrip.vue'

type Story = StoryObj<typeof InsertHintStrip>

const meta: Meta<typeof InsertHintStrip> = {
  title: 'Page banner/InsertHintStrip',
  component: InsertHintStrip,
  tags: ['autodocs'],
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          'Insert hint, direction A (2026-12-02): a 64 px one-line strip, "Type [/] [mermaid] in your page. ' +
          'Press Enter.", with the other two macro names as links, "Show me" and one close X. A link swaps ' +
          'the word in the chip. "Show me" opens the animated banner below the strip (256 px in all); ' +
          '"Hide" closes it. The component emits shown, tab-change, expand, replay and dismiss; it sends no analytics itself.',
      },
    },
  },
  args: {
    onShown: fn(),
    'onTab-change': fn(),
    onExpand: fn(),
    onReplay: fn(),
    onDismiss: fn(),
    reducedMotion: true,
  },
}

export default meta

/** Default: the strip alone, Mermaid word, no animation. */
export const Default: Story = {
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByTestId('insert-hint-strip-word')).toHaveTextContent('mermaid')
    await expect(canvas.getByRole('button', { name: /Show me/ })).toBeInTheDocument()
  },
}

/** A link swapped the word to drawio; the links now list Mermaid and Swagger. */
export const WordSwappedToDrawio: Story = {
  play: async ({ args }) => {
    const canvas = within(document.body)
    await userEvent.click(await canvas.findByRole('button', { name: 'draw.io' }))
    await expect(canvas.getByTestId('insert-hint-strip-word')).toHaveTextContent('drawio')
    await expect(canvas.getByRole('button', { name: 'Mermaid' })).toBeInTheDocument()
    await expect(args['onTab-change']).toHaveBeenLastCalledWith({ tab: 'drawio', source: 'click' })
  },
}

/** Show me clicked: the animated banner is open below the strip, without its own X. */
export const Expanded: Story = {
  play: async ({ args }) => {
    const canvas = within(document.body)
    await userEvent.click(await canvas.findByRole('button', { name: /Show me/ }))
    await expect(await canvas.findByRole('tab', { name: /Mermaid/ })).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByRole('button', { name: /Hide/ })).toBeInTheDocument()
    await expect(canvas.getAllByRole('button', { name: 'Dismiss' })).toHaveLength(1)
    await expect(args.onExpand).toHaveBeenCalledWith({ tab: 'mermaid' })
  },
}
