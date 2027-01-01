// @ts-expect-error -- resolved by Storybook's Vite pipeline
import type { Meta, StoryObj } from '@storybook/vue3-vite';
import SyncStatusIcon from './SyncStatusIcon.vue';

/**
 * ADR-0013 5.6 — the author's sync state beside the macro title (Figma Conf
 * App 812-592). Shown only in the author's browser, from its local copy.
 * Hover or focus shows the status-only tooltip.
 */
const meta: Meta<typeof SyncStatusIcon> = {
  title: 'Viewer/SyncStatusIcon',
  component: SyncStatusIcon,
  render: (args) => ({
    components: { SyncStatusIcon },
    setup: () => ({ args }),
    template: '<div style="display:flex;align-items:center;gap:4px;padding:16px 16px 80px;font:600 14px system-ui">Checkout sequence<SyncStatusIcon v-bind="args" /></div>',
  }),
};
export default meta;
type Story = StoryObj<typeof SyncStatusIcon>;

export const NotSyncedCreate: Story = { args: { status: { state: 'not_synced', operation: 'create' } } };
export const NotSyncedEdit: Story = { args: { status: { state: 'not_synced', operation: 'update' } } };
export const Syncing: Story = { args: { status: { state: 'syncing', operation: 'create' } } };
export const FailedNoPermission: Story = { args: { status: { state: 'failed', operation: 'create' } } };
/** A Failed edit: others still see the last synced version, so no "only you". */
export const FailedNoPermissionEdit: Story = { args: { status: { state: 'failed', operation: 'update' } } };
export const Synced: Story = { args: { status: { state: null, operation: null } } };
/** #1604: the page edit check answered "cannot update"; the kept copy stays, a click copies its source. */
export const NoEditPermission: Story = { args: { status: { state: 'no_edit_permission', operation: 'update', source: 'Alice->Bob: hello' } } };
