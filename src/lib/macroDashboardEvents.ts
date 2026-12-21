export const MACRO_DASHBOARD_EVENTS = [
  'macro_viewed',
  'macro_create_succeeded',
  'macro_save_succeeded',
] as const;

export type MacroDashboardEvent = typeof MACRO_DASHBOARD_EVENTS[number];
