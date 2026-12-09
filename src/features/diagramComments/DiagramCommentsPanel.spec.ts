import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  readDiagramComments: vi.fn(),
  readUsers: vi.fn(),
  postDiagramComment: vi.fn(),
}))
vi.mock('./confluenceComments', async (importOriginal) => ({ ...(await importOriginal<object>()), ...api }))
const track = vi.hoisted(() => vi.fn())
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: track }))
const navigate = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@forge/bridge', () => ({ router: { navigate } }))
const closeView = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@/model/globals/forgeGlobal', () => ({ getView: vi.fn(async () => ({ close: closeView })) }))

import { ConfluenceStatusError } from './confluenceComments'
import DiagramCommentsPanel from './DiagramCommentsPanel.vue'
import type { CommentsModalContext } from './constants'

const context: CommentsModalContext = {
  host: { id: '123', kind: 'page' },
  pageUrl: 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Title?focusedCommentId=1',
  localId: 'L1',
  diagramId: '9',
  diagramTitle: 'Checkout flow',
  creatorAccountId: 'creator-1',
  macroType: 'mermaid',
}
const human = { accountId: 'creator-1', displayName: 'Ada', accountType: 'atlassian' }
const app = { accountId: 'creator-1', displayName: 'ZenUML Lite', accountType: 'app' }
const listed = { id: 'c1', authorId: 'reader-2', createdAt: '2026-12-10T01:00:00.000Z', text: 'Why two arrows?', diagramId: '9', nonce: 'x' }
const users = (...list: Array<{ accountId: string; displayName: string; accountType: string }>) => new Map(list.map(u => [u.accountId, u]))

async function open(creator = human) {
  api.readUsers.mockResolvedValue(users(creator, { accountId: 'reader-2', displayName: 'Ben', accountType: 'atlassian' }))
  const wrapper = mount(DiagramCommentsPanel, { props: { context } })
  await flushPromises()
  return wrapper
}

async function postText(wrapper: Awaited<ReturnType<typeof open>>, text: string) {
  await wrapper.get('[data-testid="diagram-comments-input"]').setValue(text)
  await wrapper.get('[data-testid="diagram-comments-post"]').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  api.readDiagramComments.mockResolvedValue([listed])
})

describe('DiagramCommentsPanel', () => {
  it('lists this diagram\'s comments with a count and their authors', async () => {
    const wrapper = await open()
    expect(api.readDiagramComments).toHaveBeenCalledWith(context.host, '9')
    expect(api.readUsers).toHaveBeenCalledWith(['creator-1', 'reader-2'])
    expect(wrapper.get('[data-testid="diagram-comments-count"]').text()).toBe('· 1')
    expect(wrapper.get('[data-testid="diagram-comment"]').text()).toContain('Ben')
    expect(wrapper.get('[data-testid="diagram-comment"]').text()).toContain('Why two arrows?')
    expect(track).toHaveBeenCalledWith('diagram_comment_panel_opened', { feature_area: 'diagram_comments', surface: 'modal', macro_type: 'mermaid' })
  })

  it('posts with an @mention of a human creator and a back-link to this macro, then reloads', async () => {
    api.postDiagramComment.mockResolvedValue({ kind: 'posted', readBack: false })
    const wrapper = await open()
    expect(wrapper.get('[data-testid="diagram-comments-mention"]').text()).toBe('Mentions @Ada, who created this diagram.')
    await postText(wrapper, 'Is step 3 right?')
    const [host, diagramId, nonce, adf] = api.postDiagramComment.mock.calls[0]
    expect([host, diagramId]).toEqual([context.host, '9'])
    expect(adf.content[0].content[0]).toEqual({ type: 'mention', attrs: { id: 'creator-1', text: '@Ada' } })
    expect(adf.content.at(-1).content[0].marks[0].attrs.href).toBe(
      `https://example.atlassian.net/wiki/spaces/SD/pages/123/Title?zenumlDiagram=9&zenumlLocal=L1&zn=${nonce}`,
    )
    expect(track).toHaveBeenCalledWith('diagram_comment_posted', expect.objectContaining({ has_creator_mention: true, is_read_back: false }))
    expect((wrapper.get('[data-testid="diagram-comments-input"]').element as HTMLTextAreaElement).value).toBe('')
    expect(api.readDiagramComments).toHaveBeenCalledTimes(2)
  })

  it('does not mention a creator that is an app account (sample page, Lite-to-Full conversion)', async () => {
    api.postDiagramComment.mockResolvedValue({ kind: 'posted', readBack: false })
    const wrapper = await open(app)
    expect(wrapper.get('[data-testid="diagram-comments-mention"]').text()).toBe('No one is mentioned: an app created this diagram.')
    await postText(wrapper, 'Hello')
    expect(JSON.stringify(api.postDiagramComment.mock.calls[0][3])).not.toContain('mention')
    expect(track).toHaveBeenCalledWith('diagram_comment_posted', expect.objectContaining({ has_creator_mention: false }))
  })

  it('a 5xx whose read-back found the comment counts as posted, with no retry prompt', async () => {
    api.postDiagramComment.mockResolvedValue({ kind: 'posted', readBack: true })
    const wrapper = await open()
    await postText(wrapper, 'Hello')
    expect(wrapper.find('[data-testid="diagram-comments-notice"]').exists()).toBe(false)
    expect(track).toHaveBeenCalledWith('diagram_comment_posted', expect.objectContaining({ is_read_back: true }))
  })

  it('an uncertain post that the read-back did not find: keeps the text and asks to retry', async () => {
    api.postDiagramComment.mockResolvedValue({ kind: 'not_saved', status: 503 })
    const wrapper = await open()
    await postText(wrapper, 'Hello')
    expect(wrapper.get('[data-testid="diagram-comments-notice"]').text()).toBe('Your comment was not posted. Your text is kept; try again.')
    expect((wrapper.get('[data-testid="diagram-comments-input"]').element as HTMLTextAreaElement).value).toBe('Hello')
    expect(track).toHaveBeenCalledWith('diagram_comment_post_failed', expect.objectContaining({ failure_reason: 'not_saved', http_status: 503 }))
  })

  it('a failed read-back: says it could not confirm, and does not ask to retry', async () => {
    api.postDiagramComment.mockRejectedValue(new ConfluenceStatusError(500, '/x'))
    const wrapper = await open()
    await postText(wrapper, 'Hello')
    expect(wrapper.get('[data-testid="diagram-comments-notice"]').text()).toContain("couldn't confirm whether your comment was posted")
    expect(track).toHaveBeenCalledWith('diagram_comment_post_failed', expect.objectContaining({ failure_reason: 'unconfirmed', http_status: 500 }))
  })

  it('a load failure shows the error and can be retried', async () => {
    api.readDiagramComments.mockRejectedValueOnce(new ConfluenceStatusError(429, '/x'))
    const wrapper = await open()
    expect(wrapper.find('[data-testid="diagram-comments-load-error"]').exists()).toBe(true)
    expect(track).toHaveBeenCalledWith('diagram_comment_load_failed', expect.objectContaining({ http_status: 429 }))
    await wrapper.get('[data-testid="diagram-comments-load-error"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="diagram-comments-list"]').exists()).toBe(true)
  })

  it('"Open in Confluence" navigates the page to that comment and closes the modal over it', async () => {
    const wrapper = await open()
    await wrapper.get('[data-testid="diagram-comment-open"]').trigger('click')
    await flushPromises()
    expect(navigate).toHaveBeenCalledWith('https://example.atlassian.net/wiki/spaces/SD/pages/123/Title?focusedCommentId=c1#comment-c1')
    expect(closeView).toHaveBeenCalledOnce()
  })
})
