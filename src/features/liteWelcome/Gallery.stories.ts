import type { Meta, StoryObj } from '@storybook/vue3-vite'
import Gallery from './Gallery.vue'

const meta = {
  title: 'Diagram gallery/Gallery',
  component: Gallery,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Gallery>

export default meta
type Story = StoryObj<typeof meta>
export const FromWelcome: Story = { args: { canReturn: true } }
export const Independent: Story = {}
