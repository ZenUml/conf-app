// Storybook only: puts a loaded comments store in the viewer header
// (headerComments), so GenericViewer stories show the 07.10 Comment entry,
// including "Comment (N)" inside More on a narrow frame.
import { stubResponses } from '@/stubs/forge-bridge'
import { buildCommentAdf } from './commentBody'
import { createCommentsStore } from './commentsStore'
import { headerComments } from './headerEntry'
import { THREAD_STATE_KEY } from './threadState'
import type { MacroTypeValue } from '@/utils/analytics/catalog'

/** off: flag off (no store, the header equals main). editor: may edit the page and comment. commenter: may comment, not edit. */
export type HeaderCommentsRole = 'off' | 'editor' | 'commenter'

const PAGE_URL = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Checkout+design'

function thread(id: string, author: string, text: string, pin: string) {
  return {
    id,
    version: { number: 1, createdAt: new Date(Date.now() - 3_600_000).toISOString(), authorId: author },
    body: { atlas_doc_format: { value: JSON.stringify(buildCommentAdf({
      text,
      mention: null,
      link: { href: `${PAGE_URL}?zenumlDiagram=9&zenumlLocal=L1&zn=n${id}${pin}`, label: 'On diagram · view at pin' },
    })) } },
  }
}

/** Stubs Confluence for the comments read and starts (or clears) the header entry. Call from a story loader. */
export async function startHeaderComments(role: HeaderCommentsRole, macroType: MacroTypeValue): Promise<void> {
  headerComments.value = null
  if (role === 'off') return
  stubResponses.confluence.unshift(
    { match: '/children?', body: { results: [], _links: {} } },
    { match: 'footer-comments?', body: { results: [
      thread('1', 'maria', 'Does the gateway validate the cart?', '&px=30&py=20&dv=1'),
      thread('2', 'aiko', 'Should charge be idempotent?', '&px=70&py=40&dv=1'),
    ], _links: {} } },
    { match: '/properties', body: { results: [{ id: 'p1', key: THREAD_STATE_KEY, version: { number: 1 }, value: { threads: {} } }] } },
    { match: 'users-bulk', body: { results: [
      { accountId: 'maria', displayName: 'Maria Kowalska', accountType: 'atlassian' },
      { accountId: 'aiko', displayName: 'Aiko Tanaka', accountType: 'atlassian' },
    ] } },
  )
  const store = createCommentsStore({
    host: { id: '123', kind: 'page' },
    pageUrl: PAGE_URL,
    localId: 'L1',
    diagramId: '9',
    diagramTitle: 'Story diagram',
    diagramVersion: 1,
    macroType,
    me: 'peng',
    pins: true,
    permissions: { comment: true, edit: role === 'editor' },
  })
  await store.load()
  headerComments.value = store
}
