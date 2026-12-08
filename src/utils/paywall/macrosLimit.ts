/**
 * The published Lite space limit: the paywall blocks at this many macros in a
 * space. One copy for the frontend (#1247). It lives outside
 * useCustomerSuccessService so MacroMetrics, which that composable imports,
 * can use it without an import cycle.
 */
export const MACROS_LIMIT = 100
