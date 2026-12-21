export const MACRO_DASHBOARD_EVENTS = [
  'macro_viewed',
  'macro_create_succeeded',
  'macro_save_succeeded',
] as const;

export type MacroDashboardEvent = typeof MACRO_DASHBOARD_EVENTS[number];

export const MACRO_DASHBOARD_BATCH = 'macro_dashboard_batch';
export const MACRO_DASHBOARD_BATCH_LIMIT = 50;
export const MACRO_DASHBOARD_MAX_AGE_MS = 48 * 60 * 60 * 1000;

export interface MacroDashboardReceipt {
  eventType: MacroDashboardEvent;
  idempotencyKey: string;
  occurredAt: string;
}
