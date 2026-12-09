// The app-wide event bus: one tiny-emitter instance shared by every module in
// an iframe. Event names and payloads are declared once in EventMap, so a
// renamed or mistyped event fails type-checking, and
// tests/unit/eventBusEvents.spec.ts fails when an event has an emitter but no
// listener (or the reverse).
// @ts-ignore tiny-emitter/instance has no type declarations
import emitter from 'tiny-emitter/instance'
import type { DraftPayload } from '@/utils/restoreDraftBanner'
import type { SaveRetryNotice } from '@/model/saveFailureDiagnosis'
import type { Diagram, DiagramType } from '@/model/Diagram/Diagram'
import type { MacroTypeValue } from '@/utils/analytics/catalog'

/** Event name → the arguments its emitter passes. */
export interface EventMap {
  // Editor save lifecycle
  'save': [];
  'save-embed': [picked: unknown];
  'saved': [customContentId: string];
  'save-error': [error: unknown];
  'save-refused': [];
  'save-failed-transient': [];
  'save-retrying': [notice: SaveRetryNotice];
  'local-copy-failed': [];
  'publish-committing': [customContentId: string];
  'publish-commit-failed': [error: unknown];
  'flash-title-error': [];
  // Drafts (restoreDraftBanner.ts)
  'draft-available': [payload: DraftPayload];
  'draft-restore': [payload: DraftPayload];
  'draft-discard': [payload: DraftPayload];
  'draft-banner-visibility': [visible: boolean];
  // Viewer and fullscreen
  'edit': [];
  'fullscreen': [options?: { openExport?: boolean }];
  'closeFullscreen': [];
  'diagramLoaded': [code: string, diagramType: DiagramType];
  'viewerRenderSettled': [renderer: string];
  'viewerContentReady': [ready: { element: HTMLElement; macroType: MacroTypeValue }];
  'updateContent': [diagram: Diagram];
  'open-feedback': [];
  // Diagram comments (#1047): what the viewer shows now, so pins match it.
  'diagram-graph-page': [index: number];
  'diagram-layout-refined': [on: boolean];
}

export type EventName = keyof EventMap;
type Handler<E extends EventName> = (...args: EventMap[E]) => unknown;

export default {
  $on: <E extends EventName>(event: E, handler: Handler<E>, ctx?: unknown) => emitter.on(event, handler, ctx),
  $once: <E extends EventName>(event: E, handler: Handler<E>, ctx?: unknown) => emitter.once(event, handler, ctx),
  $off: <E extends EventName>(event: E, handler?: Handler<E>) => emitter.off(event, handler),
  $emit: <E extends EventName>(event: E, ...args: EventMap[E]) => emitter.emit(event, ...args),
}
