import type { VersionSelection } from '@/features/diagramLink/versionLink'
import { createApp } from 'vue'
import globals from '@/model/globals'
import { getView } from '@/model/globals/forgeGlobal'
import { versionHistory, type RestoreReceipt } from '@/utils/versionHistory'
import VersionHistory from './VersionHistory.vue'

export function mountVersionHistory(modal: { customContentId: string, readOnly: boolean, initial?: VersionSelection, linkBase?: string }) {
  // This modal bypasses normal viewer bootstrap. Populate the tracker identity
  // in parallel with the history read without blocking the dialog.
  void globals.apWrapper.initializeContext()
  createApp(VersionHistory, {
    surface: 'viewer',
    initial: modal.initial,
    linkBase: modal.linkBase,
    client: versionHistory(modal.customContentId, modal.readOnly),
    async onClose(receipt?: RestoreReceipt) {
      const view = await getView()
      await view.close(receipt)
    },
  }).mount('#app')
}
