import type { MacroTypeValue } from '@/utils/analytics/catalog'
import type { CommentHost } from './confluenceComments'

/** `macroMode` of the Forge modal that lists and posts diagram comments. */
export const DIAGRAM_COMMENTS_MACRO_MODE = 'diagram-comments'

/** What the Comment button hands the modal. Built at click time in the macro iframe. */
export interface CommentsModalContext {
  host: CommentHost
  /** The host page's url, from forgeContext.extension.location. */
  pageUrl: string
  /** The macro's localId: the back-link reveals this macro. */
  localId: string
  /** The diagram's custom content id. For an Embed, the embedded diagram's id. */
  diagramId: string
  diagramTitle: string
  /** The diagram's creator (custom content authorId); absent when Confluence did not return one. */
  creatorAccountId?: string
  macroType: MacroTypeValue
}
