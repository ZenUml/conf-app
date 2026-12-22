import type { OpenApiEditorBaseline } from '@/model/OpenApi/OpenApiEditorState'
import type { PublishReview } from '@/utils/analytics/types'

export interface OpenApiDocument {
  initial: OpenApiEditorBaseline
  isNew: boolean
  saveAndExit: (review?: PublishReview) => void
}

// A reviewed source may contain comments, JSON, or an incomplete spec. Apply
// it verbatim through Swagger so Ace and the preview agree with Vuex.
export function canRestoreSpec(expected: string) {
  return expected === window.specContent && !!window.editor?.specActions?.updateSpec
}

export function restoreSpec(code: string) {
  window.editor.specActions.updateSpec(code)
}
