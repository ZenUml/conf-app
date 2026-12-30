import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import SiteSettingsCard from './SiteSettingsCard.vue'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { resetStubResponses, stubResponses } from '@/stubs/forge-bridge'

type Story = StoryObj<typeof SiteSettingsCard>
const PATH = '/api/byline-visibility'

function install(read: { status?: number; body: unknown }, write?: { status?: number; body: unknown; delayMs?: number }) {
  resetStubResponses()
  stubResponses.remote = [
    ...(write ? [{ match: PATH, method: 'POST', ...write }] : []),
    { match: PATH, ...read },
  ]
  return resetStubResponses
}
const ADMIN = { hidden: false, canManage: true }

const meta: Meta<typeof SiteSettingsCard> = {
  title: 'Get started/SiteSettingsCard',
  component: SiteSettingsCard,
  tags: ['autodocs'],
  args: { surface: 'admin_get_started', productType: 'lite' },
  decorators: [() => ({ template: '<div style="background:#F7F8F9;padding:24px;max-width:1120px;"><story /></div>' })],
  beforeEach: () => {
    forgeGlobal.isForge = false
    forgeGlobal.forgeContext = { accountId: 'storybook-user', cloudId: 'example-cloud' } as any
  },
}
export default meta

export const On: Story = {
  beforeEach: () => install({ body: ADMIN }),
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByRole('switch')).toBeChecked() },
}

export const Saving: Story = {
  beforeEach: () => install({ body: ADMIN }, { body: { hidden: true }, delayMs: 3_600_000 }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('switch'))
    await expect(await canvas.findByText('Saving…')).toBeVisible()
  },
}

export const Off: Story = {
  beforeEach: () => install({ body: ADMIN }, { body: { hidden: true } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('switch'))
    await expect(await canvas.findByTestId('site-settings-off-info')).toBeVisible()
    await expect(canvas.getByRole('switch')).not.toBeChecked()
  },
}

export const SaveFailed: Story = {
  beforeEach: () => install({ body: ADMIN }, { status: 502, body: { error: 'write_failed' } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('switch'))
    await expect(await canvas.findByTestId('site-settings-save-failed')).toBeVisible()
    await expect(canvas.getByRole('switch')).toBeChecked()
  },
}

/** The state is unknown, so no switch and no "turned off" line. */
export const LoadFailed: Story = {
  beforeEach: () => install({ status: 502, body: { error: 'setting_unreadable' } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByTestId('site-settings-load-failed')).toBeVisible()
    await expect(canvas.queryByRole('switch')).toBeNull()
  },
}

export const NonAdminLinksOff: Story = {
  args: { surface: 'apps_page' },
  beforeEach: () => install({ body: { hidden: true, canManage: false } }),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByTestId('site-settings-notice')).toBeVisible())
  },
}
