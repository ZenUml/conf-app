import { Diagram } from '@/model/Diagram/Diagram';
import { PublishBlockReason } from '@/model/editDupGate';
import type { DiagramAttribution } from '@/model/DiagramAttribution';

export interface DiagramLoadError {
  /** The content may exist; offer "Try again" even without a content id (ADR-0013). */
  retryable?: boolean;
  directFetchStatus?: 'ok' | 'not_found' | 'other_error';
  httpStatus?: number;
  errorCode?: string;
  errorClass?: 'thrown' | 'structured' | 'malformed';
  /** Thrown fetch only: rejection name and scrubbed message (fetchErrorDiagnostics). */
  errorName?: string;
  errorMessage?: string;
  /**
   * The load produced a document that LOOKS renderable but is not the one the
   * macro asked for (a Board macro holding only a legacy Diagram body).
   * classifyViewerLoadOutcome lets a terminal error beat displayability;
   * a non-terminal error never masks a document a recovery path restored.
   */
  terminal?: boolean;
  /** Same-page sibling lookup after a 404. Absent when no lookup ran. */
  probeOutcome?: ProbeOutcome;
  /** Page snapshot attachment fallback. Absent where there is none to try. */
  snapshotLookup?: SnapshotLookup;
}

export type ProbeOutcome =
  | 'no_sibling'
  | 'lookup_failed'
  | 'lookup_truncated'
  | 'multiple_siblings'
  | 'sibling_unreadable';

export type SnapshotLookup = 'none' | 'read_failed';

export type ViewerLoadState =
  | null
  | 'loading'
  | 'ready'
  | 'failed_with_source'
  | 'failed_without_source';

export interface RootState {
  diagram: Diagram
  // Flipped true once the viewer's async loadDiagram() has resolved (success
  // OR failure); only ForgeEmbedViewer reads it. Optional because most store
  // consumers never touch it.
  diagramLoadComplete?: boolean
  viewerLoadState: ViewerLoadState;
  loadError: DiagramLoadError | null;
  // Ephemeral attribution from Confluence's custom-content envelope. Keep it
  // outside Diagram so it can never round-trip into stored diagram bodies.
  diagramAttribution: DiagramAttribution | null;
  // Editor-side backstop (model/editDupGate.ts): non-null when the mounted
  // doc is a copy in a surface that cannot write a forked id back into the
  // macro config — Header.vue disables Publish and the save handler refuses.
  // Deliberately OUTSIDE `diagram`: UI/control-plane flags on the diagram
  // body round-trip into storage and drafts (the ZEN-1170 trap).
  publishBlock?: PublishBlockReason | null
  error: any,
}
