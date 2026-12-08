import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import LiteLicenceInactiveStrip from './LiteLicenceInactiveStrip.vue'
import { adminMessage } from '@/features/liteLicenceInactive/state'

type Story = StoryObj<typeof LiteLicenceInactiveStrip>

const width = (px: number) => () => ({ template: `<div style="width:${px}px;border:1px solid #DCDFE4"><story /></div>` })

const meta: Meta<typeof LiteLicenceInactiveStrip> = {
  title: 'Page banner/LiteLicenceInactiveStrip',
  component: LiteLicenceInactiveStrip,
  tags: ['autodocs'],
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          'Item 236 (Figma Conf App 06.22). Lite only, highest priority in the page-banner slot, shown in page view '
          + 'and in the editor to every reader and editor of a Lite site whose free subscription was cancelled while the '
          + 'app is still installed. No purchase control. "Copy message for admin" copies a short message with the site, '
          + 'the date and the reactivation path; when the clipboard is denied the message shows for manual copy. '
          + 'The close button hides the banner for 3 days.',
      },
    },
  },
  args: {
    phrase: 'around 13 December',
    message: adminMessage('example-tenant.atlassian.net', 'around 13 December'),
    copyState: 'idle',
    onCopy: fn(),
    onDismiss: fn(),
  },
}

export default meta

/** A: wide (1280) page frame. */
export const Wide: Story = {
  decorators: [width(1280)],
  play: async ({ args }) => {
    const canvas = within(document.body)
    await expect(canvas.getByText('ZenUML Lite is no longer active on this site')).toBeInTheDocument()
    await expect(canvas.getByTestId('lite-licence-inactive-body')).toHaveTextContent('around 13 December')
    await userEvent.click(canvas.getByTestId('lite-licence-inactive-copy'))
    await expect(args.onCopy).toHaveBeenCalledOnce()
    await userEvent.click(canvas.getByTestId('lite-licence-inactive-dismiss'))
    await expect(args.onDismiss).toHaveBeenCalledOnce()
  },
}

/** C: narrow (760) page frame: the button wraps below the text. */
export const Narrow: Story = { decorators: [width(760)] }

/** E: the predicted date has passed and the app is still installed. */
export const DatePassed: Story = {
  decorators: [width(760)],
  args: { phrase: 'at any time', message: adminMessage('example-tenant.atlassian.net', 'at any time') },
  play: async () => {
    await expect(within(document.body).getByTestId('lite-licence-inactive-body')).toHaveTextContent('may remove the app at any time.')
  },
}

/** After a successful copy. */
export const Copied: Story = {
  decorators: [width(1280)],
  args: { copyState: 'copied' },
  play: async () => {
    await expect(within(document.body).getByTestId('lite-licence-inactive-copy')).toHaveTextContent('Copied ✓')
  },
}

/** Clipboard denied by the Forge sandbox: the message shows for manual copy. */
export const CopyFailed: Story = {
  decorators: [width(760)],
  args: { copyState: 'failed' },
  play: async () => {
    await expect(within(document.body).getByTestId('lite-licence-inactive-message')).toHaveValue(
      adminMessage('example-tenant.atlassian.net', 'around 13 December'),
    )
  },
}
