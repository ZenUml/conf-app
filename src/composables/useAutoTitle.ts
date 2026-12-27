import { ref } from 'vue'
import store from '@/model/store2'
import aiGenerateTitle from '@/apis/aiGenerateTitle'
import { resetFeatureFlagsForTests } from '@/apis/aiTitleFeatureFlag'
import { DiagramType } from '@/model/Diagram/Diagram'
import { NOT_TITLE_LIKE, isSavedRefusalTitle, looksLikeTitle } from '@/lib/aiTitleGuard.js'
import { singleShortLabel } from '@/utils/graph/extractGraphText'
import { hashString } from '@/utils/hashString'
import { toast } from '@/utils/toast'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'

export const TYPEWRITER_MS_PER_CHAR = 40
export const SPARK_FADEOUT_MS = 400

// AI title generation is available in every product. Keep this state for the
// UI's loading and animation flow, but do not make a runtime feature-flag
// request before exposing the control.
const aiTitleEnabled = ref(true)
const isGeneratingTitle = ref(false)
const isAnimating = ref(false)
const displayedTitle = ref('')
const showSpark = ref(false)
const sparkFadingOut = ref(false)
const showDismiss = ref(false)
const autoNameAnimationDone = ref(false)
const hasManuallyEditedTitle = ref(false)
// True once we've recorded `ai_title_modified` for the CURRENT generated title.
// onInput fires on every keystroke (DiagramTitleInput.vue), so without this latch
// a single edit emitted one event per character. Reset whenever a fresh title is
// generated, so each generated-then-edited title records exactly one modify.
const aiTitleModifyTracked = ref(false)
const lastGeneratedContentHash = ref<string | null>(null)
// The title the model produced, as committed to the store. Read only while
// autoNameAnimationDone is true; both are set together in generate().
let lastGeneratedTitle = ''
// The current title when auto-title made it from the untouched sample a new
// diagram opens on, else ''. Such a title may be replaced once by a title for
// the user's own code; every other existing title is final.
let sampleTitle = ''
// Whether the generation in flight is for the untouched sample.
let generatingFromSample = false
// Set when a paste replaced the sample: the sample's body and the title that
// belongs to it ('' when it had not arrived yet). Null once the user titles the
// diagram themselves.
let replacedSample: { code: string; title: string } | null = null

let genToken = 0

const MERMAID_TYPE_MAP: Record<string, string> = {
  graph: 'flow chart',
  flowchart: 'flow chart',
  sequenceDiagram: 'sequence',
  gantt: 'gantt chart',
  classDiagram: 'class',
  gitGraph: 'git',
  erDiagram: 'entity relationship',
  journey: 'journey',
  quadrantChart: 'quadrant chart',
  'xychart-beta': 'xy chart',
}

function getMermaidType(dsl: string): string {
  const first = dsl.trim().split('\n')[0].split(' ')[0]
  return MERMAID_TYPE_MAP[first] || first
}

function titleTypeParam(diagramType: DiagramType, code: string): string {
  if (diagramType === DiagramType.Mermaid) return getMermaidType(code)
  if (diagramType === DiagramType.PlantUml) return DiagramType.PlantUml
  // Graph (DrawIO) has no text DSL — DrawIoExtension feeds the extracted shape
  // labels as `code`. 'flowchart' nudges the model to summarise the labelled
  // nodes as a process/structure rather than a sequence of messages.
  if (diagramType === DiagramType.Graph) return 'flowchart'
  if (diagramType === DiagramType.OpenApi) return 'OpenAPI specification'
  return DiagramType.Sequence
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function typeOut(title: string, token: number): Promise<void> {
  return new Promise((resolve) => {
    let i = 0
    const id = setInterval(() => {
      if (token !== genToken) {
        clearInterval(id)
        resolve()
        return
      }
      i += 1
      displayedTitle.value = title.slice(0, i)
      if (i >= title.length) {
        clearInterval(id)
        resolve()
      }
    }, TYPEWRITER_MS_PER_CHAR)
  })
}

function resetGenerating(): void {
  isGeneratingTitle.value = false
  isAnimating.value = false
  displayedTitle.value = ''
  showSpark.value = false
  sparkFadingOut.value = false
  showDismiss.value = false
}

export function useAutoTitle() {
  async function generate(
    trigger: 'init' | 'user',
    opts: { code: string; diagramType: DiagramType; currentTitle: string; isSample?: boolean },
  ): Promise<void> {
    const { code, diagramType, currentTitle } = opts

    if (!aiTitleEnabled.value) return
    if (isGeneratingTitle.value) return
    if (!(code || '').trim()) {
      if (trigger === 'user') toast({ message: 'Add some diagram code first', duration: 3000 })
      return
    }
    // Rule for a Graph with too little text: one short label gives the model
    // nothing to summarise, and it answers by asking for a DSL. Wait while the
    // user is editing. When a title is requested (AI button or Publish), that
    // label is the title. See docs/superpowers/specs/2026-05-31-ai-auto-title-design.md.
    const loneLabel = diagramType === DiagramType.Graph ? singleShortLabel(code) : ''
    if (loneLabel) {
      if (trigger === 'user') {
        store.dispatch('updateTitle', loneLabel)
        trackAnalyticsEvent('ai_title_label_used', {
          feature_area: 'ai',
          surface: 'editor',
          macro_type: 'graph',
        })
      }
      return
    }
    // The editor can add a trailing newline on its own; that is not new content.
    const contentHash = hashString(code.trimEnd())
    if (trigger === 'init') {
      if (hasManuallyEditedTitle.value) return
      const title = (currentTitle || '').trim()
      if (title && title !== sampleTitle) return
      if (contentHash === lastGeneratedContentHash.value) return
    }

    const isRegenerate = trigger === 'user' && autoNameAnimationDone.value

    if (trigger === 'user') replacedSample = null
    generatingFromSample = trigger === 'init' && !!opts.isSample
    const token = ++genToken
    isGeneratingTitle.value = true
    autoNameAnimationDone.value = false
    showSpark.value = true
    sparkFadingOut.value = false
    const trackProps = {
      feature_area: 'ai' as const,
      surface: 'editor' as const,
      macro_type: diagramType.toLowerCase() as any,
      generation_source: isRegenerate ? 'regenerate' : trigger,
      prompt_length: code.length,
    }
    trackAnalyticsEvent('ai_title_generation_requested', trackProps)

    try {
      const res: any = await aiGenerateTitle({ dsl: code, type: titleTypeParam(diagramType, code) })
      if (token !== genToken) return
      if (!res.ok) {
        const errText = await res.text()
        if (token !== genToken) return
        trackAnalyticsEvent('ai_title_generation_failed', { ...trackProps, failure_reason: errText })
        if (trigger === 'user') toast({ message: "Couldn't generate a title — please try again later.", duration: 3000 })
        resetGenerating()
        return
      }
      const title = (await res.text()).trim()
      if (token !== genToken) return
      if (!title) {
        resetGenerating()
        return
      }
      if (!looksLikeTitle(title)) {
        trackAnalyticsEvent('ai_title_generation_failed', { ...trackProps, failure_reason: NOT_TITLE_LIKE })
        if (trigger === 'user') toast({ message: "Couldn't generate a title — please try again later.", duration: 3000 })
        resetGenerating()
        return
      }

      trackAnalyticsEvent('ai_title_generation_succeeded', trackProps)
      lastGeneratedContentHash.value = contentHash
      isAnimating.value = true
      showDismiss.value = true
      displayedTitle.value = ''
      await typeOut(title, token)
      if (token !== genToken) return

      store.dispatch('updateTitle', title)
      isAnimating.value = false
      isGeneratingTitle.value = false
      lastGeneratedTitle = title
      sampleTitle = trigger === 'init' && opts.isSample ? title : ''
      autoNameAnimationDone.value = true
      aiTitleModifyTracked.value = false // fresh title → next manual edit is recordable

      sparkFadingOut.value = true
      await delay(SPARK_FADEOUT_MS)
      if (token !== genToken) return
      showSpark.value = false
      sparkFadingOut.value = false
    } catch (e) {
      if (token !== genToken) return
      trackAnalyticsEvent('ai_title_generation_failed', { ...trackProps, failure_reason: String(e) })
      if (trigger === 'user') toast({ message: "Couldn't generate a title — please try again later.", duration: 3000 })
      resetGenerating()
    }
  }

  function dismiss(): void {
    trackAnalyticsEvent('ai_title_dismissed', { feature_area: 'ai', surface: 'editor' })
    genToken += 1
    sampleTitle = ''
    store.dispatch('updateTitle', '')
    isAnimating.value = false
    displayedTitle.value = ''
    showDismiss.value = false
    autoNameAnimationDone.value = false
    isGeneratingTitle.value = false
    sparkFadingOut.value = true
    const token = genToken
    setTimeout(() => {
      if (token !== genToken) return
      showSpark.value = false
      sparkFadingOut.value = false
    }, SPARK_FADEOUT_MS)
  }

  // A paste replaced the sample, so its title must go: the diagram is then
  // untitled, like a blank new one. A title the user gave it stays.
  function dropSampleTitle(sampleCode: string): void {
    const title = store.state.diagram.title || ''
    if (hasManuallyEditedTitle.value || (title && title !== sampleTitle)) return
    if (isGeneratingTitle.value && generatingFromSample) cancelInFlight()
    replacedSample = { code: sampleCode, title }
    if (title) clearTitle()
  }

  // Called on every code change after that: Undo brings the sample's title back
  // with the sample, and Redo removes it again.
  function syncSampleTitle(code: string): void {
    if (!replacedSample) return
    const title = store.state.diagram.title || ''
    if (code !== replacedSample.code) {
      if (replacedSample.title && title === replacedSample.title) clearTitle()
      return
    }
    cancelInFlight()
    sampleTitle = replacedSample.title
    store.dispatch('updateTitle', sampleTitle)
    lastGeneratedContentHash.value = sampleTitle ? hashString(code.trimEnd()) : null
    autoNameAnimationDone.value = false
    showDismiss.value = false
  }

  function cancelInFlight(): void {
    genToken += 1
    lastGeneratedContentHash.value = null
    resetGenerating()
  }

  function clearTitle(): void {
    store.dispatch('updateTitle', '')
    lastGeneratedContentHash.value = null
    autoNameAnimationDone.value = false
    showDismiss.value = false
  }

  function markManualEdit(): void {
    if (autoNameAnimationDone.value && !aiTitleModifyTracked.value) {
      trackAnalyticsEvent('ai_title_modified', { feature_area: 'ai', surface: 'editor' })
      aiTitleModifyTracked.value = true // latch: ignore the rest of this edit's keystrokes
    }
    hasManuallyEditedTitle.value = true
    sampleTitle = ''
    replacedSample = null
    genToken += 1
    resetGenerating()
  }

  function onTitleCleared(): void {
    hasManuallyEditedTitle.value = false
    lastGeneratedContentHash.value = null
  }

  // Call once when an editor opens a diagram. A title saved before PR #1053 can
  // be model refusal text: empty it, so the normal title rules give the next
  // Publish a real title. Nothing is written until the user publishes.
  function clearSavedRefusalTitle(macroType: string): void {
    if (!isSavedRefusalTitle(store.state.diagram.title)) return
    store.dispatch('updateTitle', '')
    trackAnalyticsEvent('saved_refusal_title_hidden', {
      feature_area: 'ai',
      surface: 'editor',
      macro_type: macroType as any,
    })
  }

  function reset(): void {
    genToken += 1
    sampleTitle = ''
    replacedSample = null
    isGeneratingTitle.value = false
    isAnimating.value = false
    displayedTitle.value = ''
    showSpark.value = false
    sparkFadingOut.value = false
    showDismiss.value = false
    autoNameAnimationDone.value = false
    hasManuallyEditedTitle.value = false
    lastGeneratedContentHash.value = null
  }

  return {
    aiTitleEnabled,
    isGeneratingTitle,
    isAnimating,
    displayedTitle,
    showSpark,
    sparkFadingOut,
    showDismiss,
    autoNameAnimationDone,
    hasManuallyEditedTitle,
    generate,
    dismiss,
    markManualEdit,
    dropSampleTitle,
    syncSampleTitle,
    onTitleCleared,
    clearSavedRefusalTitle,
    reset,
  }
}

// Compare the saved title instead of tracking how it could have changed: an edit,
// a clear and the OpenAPI spec-title fallback all reach the save with another title.
export function notifyAiTitleSaved(opts: { title?: string; contentId?: string }): void {
  if (autoNameAnimationDone.value && opts.title === lastGeneratedTitle) {
    trackAnalyticsEvent('ai_title_accepted', {
      feature_area: 'ai',
      surface: 'editor',
      accepted_title: opts.title,
      ...(opts.contentId && { content_id: opts.contentId }),
    })
    autoNameAnimationDone.value = false
    sampleTitle = '' // published: the user kept it
  }
}

;(useAutoTitle as any).__resetForTests = () => {
  aiTitleEnabled.value = true
  isGeneratingTitle.value = false
  isAnimating.value = false
  displayedTitle.value = ''
  showSpark.value = false
  sparkFadingOut.value = false
  showDismiss.value = false
  autoNameAnimationDone.value = false
  hasManuallyEditedTitle.value = false
  aiTitleModifyTracked.value = false
  lastGeneratedContentHash.value = null
  lastGeneratedTitle = ''
  sampleTitle = ''
  generatingFromSample = false
  replacedSample = null
  genToken = 0
  resetFeatureFlagsForTests()
}
