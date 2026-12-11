import { setup, type Meta, type StoryObj } from '@storybook/vue3-vite'
import type { App } from 'vue'
import { expect, waitFor, within } from 'storybook/test'
import Workspace from '@/components/Workspace.vue'
import store from '@/model/store2'
import { DiagramType } from '@/model/Diagram/Diagram'
import forgeGlobal from '@/model/globals/forgeGlobal'
import EventBus from '@/EventBus'
import { installRestoreDraftBanner } from '@/utils/restoreDraftBanner'
import { dismissSaveFailureNotice, showSaveFailureNotice, type SaveFailureNoticeKind } from '@/utils/saveFailureNotice'
import globals from '@/model/globals'
import { resetStubResponses, stubResponses } from '@/stubs/forge-bridge'
import { NO_PAGE_EDIT_PERMISSION_MESSAGE, isNoPageEditPermissionError } from '@/features/titleDraft/canEdit'
import { showNoPageEditPermissionNotice } from '@/features/titleDraft/noPageEditPermissionNotice'

// ADR-0013 release 3, Figma 03.09 (node 823-1181): the four rare-failure
// states over the real editor. Release 3 only (local-first-sync-enabled ON).
setup((app: App) => {
  app.use(store)
})

const CODE = `title Checkout sequence
Client->"Orders API".POST /orders {
  Database.insert(order)
  return 201 Created
}`

function prepare() {
  forgeGlobal.isForge = false
  forgeGlobal.zenumlRemoteBaseUrl = 'https://storybook.example.com'
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('zenuml.mcpPromo') || key.startsWith('zenuml.starterGalleryAutoOpened.')) localStorage.removeItem(key)
  }
  for (const type of [DiagramType.Sequence, DiagramType.Mermaid]) localStorage.setItem(`zenuml.starterGalleryAutoOpened.unknown-cloud.${type}`, '1')
  store.commit('updateDiagramType', DiagramType.Sequence)
  store.commit('updateCode2', CODE)
  store.commit('updateTitle', 'Checkout sequence')
  ;(store.state as any).diagram.id = '12345'
  ;(store.state as any).diagram.isNew = false
}

const meta: Meta<typeof Workspace> = {
  title: 'Editor/Diagram/SaveFailureStates',
  component: Workspace,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Release 3 rare save failures (Figma 03.09): conflict on editor open (C2), refused at Publish (R1), Publish with no local copy (P3a), typing draft not kept (P3b).',
      },
    },
  },
}
export default meta

type Story = StoryObj<typeof Workspace>

function noticeStory(kind: SaveFailureNoticeKind, title: string, buttons: string[]): Story {
  return {
    decorators: [() => {
      prepare()
      dismissSaveFailureNotice()
      return { template: '<div style="height: 760px;"><story /></div>' }
    }],
    play: async () => {
      await new Promise((r) => setTimeout(r, 300))
      showSaveFailureNotice(kind, { publish: () => {}, copyCode: () => CODE })
      const canvas = within(document.body)
      await waitFor(() => expect(canvas.getByText(title)).toBeInTheDocument())
      for (const name of buttons) await expect(canvas.getByRole('button', { name })).toBeInTheDocument()
    },
  }
}

/** C2 · A newer version was published since the draft's base. */
export const ConflictOnOpen: Story = {
  decorators: [() => {
    prepare()
    installRestoreDraftBanner()
    return { template: '<div style="height: 760px;"><story /></div>' }
  }],
  play: async () => {
    await new Promise((r) => setTimeout(r, 300))
    EventBus.$emit('draft-available', {
      scope: 'edit:12345',
      draft: { code: CODE, title: 'Checkout sequence', savedAt: Date.now() - 5 * 60_000 },
      conflict: true,
    })
    const canvas = within(document.body)
    await waitFor(() => expect(canvas.getByText('A newer version was published')).toBeInTheDocument())
    for (const name of ['Use my changes', 'Keep published']) await expect(canvas.getByRole('button', { name })).toBeInTheDocument()
  },
}

/** R1 · Confluence refused the version at Publish; the editor stays open. */
export const RefusedAtPublish = noticeStory('refused', "Confluence didn't accept this version", ['Copy code', 'Keep editing'])

/** P3a · Publish failed and this browser could not keep a copy. */
export const NoLocalCopyAtPublish = noticeStory('local-copy-failed', 'Not saved anywhere yet', ['Publish again', 'Copy code', 'Keep editing'])

/** P3b · The typing draft could not be written (once per editor session). */
export const TypingDraftNotKept = noticeStory('draft-write-failed', "This browser isn't keeping a backup", ['Publish', 'Copy code', 'Dismiss'])

/**
 * Publish by someone who cannot edit the page: the shared write asks
 * Confluence first, gets "no", and sends nothing. The editor stays open with
 * a plain message; no "Not synced" state and nothing kept for a later sync.
 */
export const NoPageEditPermissionAtPublish: Story = {
  decorators: [() => {
    prepare()
    dismissSaveFailureNotice()
    resetStubResponses()
    forgeGlobal.forgeContext = { accountId: 'storybook-page-reader', cloudId: 'storybook-cloud', extension: { content: { id: 'storybook-page' } } } as any
    stubResponses.confluence.push({ match: '/permission/check', body: { hasPermission: false } })
    // Any write that got past the check would land here and be visible below.
    stubResponses.confluence.push({ match: '/custom-content/12345', body: { id: '12345', version: { number: 3 } } })
    return { template: '<div style="height: 760px;"><story /></div>' }
  }],
  play: async () => {
    await new Promise((r) => setTimeout(r, 300))
    const existing = { id: '12345', type: 'ac:zenuml-content-sequence', status: 'current', pageId: 'storybook-page', title: 'Checkout sequence', version: { number: 2 } } as any
    let refused = false
    try {
      await globals.apWrapper.updateCustomContentV2(existing, { ...(store.state as any).diagram })
    } catch (error) {
      refused = isNoPageEditPermissionError(error)
      if (refused) showNoPageEditPermissionNotice()
    }
    await expect(refused).toBe(true)
    const canvas = within(document.body)
    await waitFor(() => expect(canvas.getByText(NO_PAGE_EDIT_PERMISSION_MESSAGE)).toBeInTheDocument())
    await expect(canvas.queryByText(/Not synced/)).not.toBeInTheDocument()
  },
}
