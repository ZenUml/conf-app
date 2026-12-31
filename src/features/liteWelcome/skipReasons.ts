export const pilotIneligibleReasons = [
  'pilot_first_touch_missing', 'pilot_first_touch_ineligible', 'pilot_waiting_period',
  'pilot_full_installed', 'pilot_exempt',
] as const

export const pilotLookupSkipReasons = [
  'pilot_unassigned', 'pilot_assignment_timeout', 'pilot_assignment_failed',
  'pilot_verification_timeout', 'pilot_verification_failed', ...pilotIneligibleReasons,
] as const

export const claimRejectionReasons = [
  'claim_unassigned', 'claim_ineligible', 'claim_failed', 'claim_denied', ...pilotIneligibleReasons,
] as const

export const verificationReads = ['first_touch', 'exemptions', 'full_status'] as const
export type VerificationRead = typeof verificationReads[number]

/** A verification read sent a second time, and which attempt answered. `claim_` marks the recheck before opening. */
export type ReadRetry = `${'' | 'claim_'}${VerificationRead}:${'first' | 'second' | 'none'}`
const retry = new RegExp(`^(${verificationReads.join('|')}):(first|second|none)$`)

export function parseReadRetries(value: unknown, prefix: '' | 'claim_' = ''): ReadRetry[] | undefined {
  const found = Array.isArray(value) ? value.filter(item => typeof item === 'string' && retry.test(item)) : []
  return found.length ? found.map(item => `${prefix}${item}` as ReadRetry) : undefined
}

export type PilotLookupSkipReason = typeof pilotLookupSkipReasons[number]
export type PilotVerificationResult = typeof pilotIneligibleReasons[number] | 'pilot_verification_failed'

export const bannerSkipReasons = {
  paywall: 'banner_paywall', 'paywall-admin': 'banner_paywall_admin', 'team-share': 'banner_team_share',
  csat: 'banner_csat', unplaced: 'banner_unplaced', 'unplaced-property': 'banner_unplaced',
  'insert-hint': 'banner_insert_hint', 'whats-new': 'banner_whats_new',
} as const

export type WelcomeSkipReason =
  | PilotLookupSkipReason | typeof claimRejectionReasons[number]
  | typeof bannerSkipReasons[keyof typeof bannerSkipReasons]
  | 'csat_reply_priority' | 'targeted_survey_priority' | 'title_draft_priority'
  | 'banner_route_empty' | 'banner_route_failed' | 'targeted_survey_timeout' | 'targeted_survey_failed' | 'pilot_response_invalid' | 'pilot_control'
  | 'targeted_survey_terminal' | 'targeted_survey_property_present' | 'targeted_survey_property_timeout' | 'targeted_survey_property_failed'
  | 'context_unavailable' | 'page_editor' | 'already_attempted' | 'attempt_storage_failed' | 'page_background'
  | 'page_location_invalid' | 'gallery_unavailable' | 'context_init_failed' | 'page_identity_missing'
  | 'page_property_present' | 'page_property_timeout' | 'page_property_forbidden' | 'page_property_failed'
  | 'creator_types_missing' | 'creator_timeout' | 'creator_failed' | 'creator_inconclusive' | 'already_created'
  | 'page_background_after_checks' | 'claim_locks_unavailable' | 'claim_lock_busy' | 'claim_lock_failed'
  | 'claim_attempt_id_failed' | 'claim_background_before_request' | 'claim_timeout' | 'claim_response_invalid' | 'claim_background_after_response'
  | 'page_background_before_open' | 'modal_open_failed' | 'modal_context_invalid'
  | 'modal_render_failed' | 'modal_closed_before_shown'

export type ReportWelcomeSkip = (
  reason: WelcomeSkipReason, pendingReads?: VerificationRead[], claimRetries?: ReadRetry[],
) => false
