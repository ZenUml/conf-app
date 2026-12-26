/**
 * Where one site's data is, and how its cloudId finds it. Order matters: rows that are found through a parent come
 * before the parent, and the two tables that identify the site come last, so an interrupted run can start again.
 * `?1` is the cloudId, `?2` the domain. `key` names the primary key of a table WITHOUT ROWID. `identity` marks the last two tables.
 */
const table = (name, where = 'cloudId = ?1', key = 'rowid') => ({ kind: 'd1', store: 'DB', name, where, key });
const objects = (kind, store, name, prefix) => ({ kind, store, name, prefix });

/** Data that names the site only by its domain (`example`, or the full host of a custom domain). */
const byDomain = (target) => ({ ...target, by: 'domain' });
const ON_DOMAIN = "clientDomain IN (?2, ?2 || '.atlassian.net')";
const host = (domain) => (domain.includes('.') ? domain : `${domain}.atlassian.net`);
const key = (store, name, keyOf) => byDomain({ ...objects('kv', store, name, keyOf), exact: true });

const PRODUCTS = ['lite', 'full', 'diagramly', 'asyncapi'];
const FULL_APP_ID = 'd9e4002b-120b-426b-834b-402a4a5adce7';
const REQUESTS = 'SELECT id FROM FullscreenRecoveryRequest WHERE cloudId = ?1';

export const TARGETS = [
  objects('r2', 'EVENT_BUCKET', 'page snapshots', (id) => `page-snapshots/${id}/`),
  ...PRODUCTS.map((product) => objects('r2', 'MACRO_COUNT_SNAPSHOT_BUCKET', `macro counts (${product})`, (id) => `macro-count/v1/${product}/${id}/`)),
  objects('kv', 'SPACE_LICENSE_KV', 'space licenses', (id) => `license:${id}:`),
  objects('kv', 'KV_FEATURE_FLAGS', 'paywall policy', (id) => `paywall-enforcement:policy:${id}`),
  objects('kv', 'KV_FEATURE_FLAGS', 'Fullscreen policy', (id) => `fullscreen-recovery:policy:${id}`),
  objects('kv', 'KV_FEATURE_FLAGS', 'inactive Lite license', (id) => `lite-licence-inactive:${id}`),
  objects('kv', 'KV_FEATURE_FLAGS', 'Full license notice', (id) => `license-notice:${FULL_APP_ID}:production:${id}`),
  objects('kv', 'OAUTH_GRANT_KV', 'Agent Link macro identity', (id) => `agent-link:macro-identity:${id}`),

  { kind: 'kv-list', store: 'SPACE_LICENSE_KV', name: 'license index', key: 'license-index' },
  byDomain(objects('kv', 'confluence_plugin_features', 'macro counts (domain)', (domain) => `metrics:${domain}:`)),
  key('KV_FEATURE_FLAGS', 'first email', (domain) => `first-touch:site:${host(domain)}`),
  key('KV_FEATURE_FLAGS', 'insert hint', (domain) => `insert-hint:site:${domain}`),
  key('KV_FEATURE_FLAGS', 'welcome pilot', (domain) => `welcome:pilot:v1:${domain}`),
  byDomain(table('ClientInstallation', ON_DOMAIN)),
  byDomain(table('AnalyticsDailyCsat', ON_DOMAIN)),
  byDomain(table('MacroIconRequest', ON_DOMAIN)),

  table('CustomContentVersion', '(contentId, appId) IN (SELECT contentId, appId FROM CustomContent WHERE cloudId = ?1)'),
  table('CustomContent'),
  table('DiagramAudience', 'cloudId = ?1', 'cloudId, forgeAppId, customContentId, accountId'),
  table('title_draft', 'cloud_id = ?1'),
  table('PreparedDiagram'),
  table('ArchitectureTokenOccurrence'),
  table('MagicWriteback'),
  table('ConversionJob'),
  table('CsatMessage', 'conversationId IN (SELECT id FROM CsatConversation WHERE cloudId = ?1)'),
  table('CsatConversation'),
  table('CsatFollowup'),
  table('FeedbackReport'),
  table('TargetedSurveyClaim'),
  table('TargetedSurveyLease'),
  table('TargetedSurveyResponse'),
  table('FullscreenRecoveryMailWebhookReceipt', `outboxId IN (SELECT id FROM FullscreenRecoveryMailOutbox WHERE requestId IN (${REQUESTS}))`),
  table('FullscreenRecoveryMailOutbox', `requestId IN (${REQUESTS})`),
  table('FullscreenRecoverySupportAction', `requestId IN (${REQUESTS})`),
  table('FullscreenRecoveryRequest'),
  table('ExtensionAction'),
  table('SiteUsageSnapshotSpace', 'snapshotId IN (SELECT id FROM SiteUsageSnapshot WHERE cloudId = ?1)'),
  table('SiteUsageSnapshot'),
  table('DailyBehaviorCounter'),
  table('UserBehaviorEvent'),
  table('MacroDashboardEvent'),
  table('MacroDashboardCoverageInterval'),
  table('McpWriteUsage'),
  table('McpHeadlessSession'),
  table('LiteWelcomeClaim', 'cloudId = ?1', 'experiment, cloudId, accountId'),

  { ...table('ForgeInstallation'), identity: true },
  { ...table('AtlassianInstance'), identity: true },
];

/** Tables the tool leaves alone, with the reason. A new table must join this list or TARGETS. */
export const NOT_DELETED = {
  AnalyticsEventFact: 'cloudId has no index in this very large table; a daily job deletes rows after 45 days',
  AnalyticsDailyEventSummary: 'domain only, and no index on it in a table of 148,000 rows; nothing was added since 2026-05-16',
  AnalyticsWeeklyClientActivity: 'totals over all sites',
  AnalyticsSavedQuery: 'our own report settings',
  AppInstance: 'the only link from CustomContent rows without a cloudId to a domain (Connect era)',
  DiagramLikes: 'a user and a content id, no site (Connect era)',
  ForgeApp: 'our own apps',
  MacroDashboardFirstIngest: 'one date per product',
  McpRenderRate: 'keyed by a hashed caller address, no site',
  McpRenderUntracked: 'totals over all sites',
  AgentLinkOAuthRefreshChain: 'belongs to a user, no site; expires',
  AgentLinkOAuthRefreshToken: 'belongs to a user, no site; expires',
};
