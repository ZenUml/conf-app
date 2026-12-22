export const pilotLookupSkipReasons = [
  'pilot_unassigned', 'pilot_assignment_timeout', 'pilot_assignment_failed',
  'pilot_verification_timeout', 'pilot_verification_failed', 'pilot_ineligible',
] as const

export const claimRejectionReasons = [
  'claim_unassigned', 'claim_ineligible', 'claim_failed', 'claim_denied',
] as const

export type PilotLookupSkipReason = typeof pilotLookupSkipReasons[number]
export type ClaimRejectionReason = typeof claimRejectionReasons[number]

export type WelcomeSkipReason =
  | PilotLookupSkipReason | ClaimRejectionReason
  | 'banner_priority' | 'csat_reply_priority' | 'targeted_survey_priority' | 'title_draft_priority'
  | 'banner_route_failed' | 'targeted_survey_timeout' | 'targeted_survey_failed' | 'pilot_response_invalid' | 'pilot_control'
  | 'context_unavailable' | 'page_editor' | 'already_attempted' | 'attempt_storage_failed' | 'page_background'
  | 'page_location_invalid' | 'gallery_unavailable' | 'context_init_failed' | 'page_identity_missing'
  | 'page_property_present' | 'page_property_timeout' | 'page_property_forbidden' | 'page_property_failed'
  | 'creator_types_missing' | 'creator_timeout' | 'creator_failed' | 'creator_inconclusive' | 'already_created'
  | 'page_background_after_checks' | 'claim_locks_unavailable' | 'claim_lock_busy' | 'claim_lock_failed'
  | 'claim_background_before_request' | 'claim_timeout' | 'claim_response_invalid' | 'claim_background_after_response'
  | 'page_background_before_open' | 'modal_open_failed' | 'modal_context_invalid'
  | 'modal_render_failed' | 'modal_closed_before_shown'

export type ReportWelcomeSkip = (reason: WelcomeSkipReason) => false
