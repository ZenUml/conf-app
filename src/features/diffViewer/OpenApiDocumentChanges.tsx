import React, { useLayoutEffect, useMemo, useRef } from 'react'
import { createApp, h, shallowRef } from 'vue'
import { DiagramType } from '@/model/Diagram/Diagram'
import { captureOpenApiEditorBaseline, type OpenApiEditorBaseline } from '@/model/OpenApi/OpenApiEditorState'
import type { Snapshot } from './document'
import type { PublishReview } from '@/utils/analytics/types'
import DocumentChanges from './DocumentChanges.vue'

interface Props {
  current: OpenApiEditorBaseline
  saved: OpenApiEditorBaseline | null
  isNew: boolean
  saving: boolean
  publishDisabled: boolean
  draftReady: boolean
  restore: (patch: Partial<Snapshot>, hasRemaining: boolean) => boolean
  onPublish: () => void
  review: React.MutableRefObject<{ publishMetrics(): PublishReview | undefined } | null>
}

// Keep a single instance (including the open review and its keyboard focus)
// across React renders. Only a real source/title change invalidates a review.
export function OpenApiDocumentChanges({ current, saved, review, ...props }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const baseline = useMemo(() => saved && { ...saved, diagramType: DiagramType.OpenApi }, [saved])
  const diagram = useMemo(() => ({ ...current, diagramType: DiagramType.OpenApi }), [current.code, current.title])
  const resolveSpecTitle = (code: string) => captureOpenApiEditorBaseline({ code, title: current.title }).title
  const state = { ...props, diagram, baseline, pendingSync: false, resolveSpecTitle }
  const bridge = useRef(shallowRef(state))
  useLayoutEffect(() => { bridge.current.value = state })
  useLayoutEffect(() => {
    const app = createApp({
      render: () => h(DocumentChanges, { ...bridge.current.value, ref: (instance) => {
        review.current = instance as typeof review.current
      } }),
    })
    app.mount(host.current!)
    return () => app.unmount()
  }, [review])
  return <div className="pl-1.5" ref={host} />
}
