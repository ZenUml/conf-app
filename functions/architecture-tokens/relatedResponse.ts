// The /api/architecture-tokens/related response, shared by the backend
// (service.ts, api/architecture-tokens/related.ts) and the viewer
// (src/services/ArchitectureTokens.ts). Types only: the frontend imports this
// file, so it must not import backend modules.

export interface RelatedPage {
  contentId: string;
  pageId: string;
  pageTitle: string;
  spaceKey: string;
  rawLabelThere: string;
}

export interface RelatedParticipant {
  actorId: string;
  rawLabel: string;
  /** At most PAGES_SHOWN distinct pages, nearest first; one page can hold several diagrams. */
  related: RelatedPage[];
  /** Every page the index holds for this name; the circle shows this, `related` is a slice. */
  relatedTotal: number;
}

export type LookupOutcome = 'indexed' | 'index_miss';

/**
 * The case behind `error_kind: 'stale_index'`. `version_mismatch`: the live diagram is at
 * another version than its index rows. `not_in_live_read`: the viewer's live read did not
 * return the diagram at all. `no_page_container`: it was returned, but without a pageId (for
 * example on a blog post). `contentVersion` is the indexed version in all three.
 */
export type StaleReason = 'version_mismatch' | 'not_in_live_read' | 'no_page_container';

/** Which writer produced a diagram's index rows, read from their run id. */
export type IndexSource = 'save' | 'heal' | 'backfill' | 'unknown';

interface RelatedResponseBase {
  indexedAt: string | null;
  contentVersion: number | null;
  participants: RelatedParticipant[];
}

export interface RelatedSuccess extends RelatedResponseBase {
  lookup_outcome: LookupOutcome;
  error_kind?: undefined;
}

export interface RelatedStaleIndex extends RelatedResponseBase {
  error_kind: 'stale_index';
  stale_reason: StaleReason;
  /** The live version, when `stale_reason` is `version_mismatch`. */
  live_version?: number;
  index_source: IndexSource;
  lookup_outcome?: undefined;
}

export interface RelatedFailure extends RelatedResponseBase {
  /** `lookup_failed` comes from the handler when the lookup throws. */
  error_kind: 'confluence_unavailable' | 'lookup_failed';
  lookup_outcome?: undefined;
}

export type RelatedResponse = RelatedSuccess | RelatedStaleIndex | RelatedFailure;
