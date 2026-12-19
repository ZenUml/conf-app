export const WELCOME_EXPERIMENT = 'lite-welcome-v1'
export const WELCOME_GALLERY_ROUTE = 'zenuml-diagram-gallery'
// The installation sample has four diagrams. A fifth result closes the gate.
export const WELCOME_CANDIDATE_LIMIT = 5
export const WELCOME_ROLLOUT_FLAG = 'lite-welcome-pilot-enabled'

export interface WelcomePilot {
  arm: 'welcome' | 'control'
  experiment: typeof WELCOME_EXPERIMENT
  expires_at: string
}

export function parseWelcomePilot(value: unknown, now = Date.now()): WelcomePilot | null {
  if (!value || typeof value !== 'object') return null
  const { arm, experiment, expires_at } = value as Partial<WelcomePilot>
  if ((arm !== 'welcome' && arm !== 'control') || experiment !== WELCOME_EXPERIMENT
    || typeof expires_at !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(expires_at)) return null
  const date = new Date(expires_at)
  if (!(date.getTime() > now) || date.toISOString().slice(0, 19) !== expires_at.slice(0, 19)) return null
  return { arm, experiment, expires_at }
}
