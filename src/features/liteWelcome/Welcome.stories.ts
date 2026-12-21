import type { Meta, StoryObj } from '@storybook/vue3-vite'
import WelcomeDialog from './WelcomeDialog.vue'

const meta = {
  title: 'Modal/Welcome',
  component: WelcomeDialog,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof WelcomeDialog>

export default meta
type Story = StoryObj<typeof meta>
export const Welcome: Story = {}
