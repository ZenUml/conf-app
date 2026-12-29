/**
 * Where one site's data is, and how its cloudId finds it. Order matters: rows that are found through a parent come
 * before the parent, and the two tables that identify the site come last, so an interrupted run can start again.
 * `?1` is the cloudId, in BY_DOMAIN the domain. `key` names the primary key of a table WITHOUT ROWID. `identity` marks the last two tables.
 */
const table = (name, where = 'cloudId = ?1', key = 'rowid') => ({ kind: 'd1', store: 'DB', name, where, key });
const objects = (kind, store, name, prefix) => ({ kind, store, name, prefix });

const ON_DOMAIN = "clientDomain IN (?1, ?1 || '.atlassian.net')";
const host = (domain) => (domain.includes('.') ? domain : `${domain}.atlassian.net`);
const key = (store, name, keyOf) => ({ ...objects('kv', store, name, keyOf), exact: true });

const PRODUCTS = ['lite', 'full', 'diagramly', 'asyncapi'];
const FULL_APP_ID = 'd9e4002b-120b-426b-834b-402a4a5adce7';
const REQUESTS = 'SELECT id FROM FullscreenRecoveryRequest WHERE cloudId = ?1';

/** Why a diagram stays, by code. Only a diagram whose ownership is proven is deleted; a missing or unclear record is no proof. */
export const UNPROVEN = {
  'audience-differs': 'the view records do not confirm the owner',
  'no-version-dates': 'the diagram was made before its app saved a date for each version, so equal dates prove nothing',
  'cloudid-not-saved': 'no save wrote the cloudId of the diagram; it may have been filled in later',
  'version-site-differs': 'a version was saved by another site',
  'version-date-differs': 'a version names no site and does not have the creation date of the diagram',
};
/**
 * Until #1724 each version got the creation date of its diagram. The backend that Lite, Diagramly and AsyncAPI share has
 * the change since 2026-12-23 19:02 UTC, the Full backend since 2026-12-26 21:03 UTC. By app: the first whole UTC day with
 * it.
 */
const VERSION_DATES = {
  '8ad26115-211f-4216-971b-0540f606303d': '2026-12-24',
  '01ede8b1-4e88-451a-b9ef-89eeef93afaf': '2026-12-24',
  '49017727-af19-4ab6-8d5a-7d28108936b6': '2026-12-24',
  [FULL_APP_ID]: '2026-12-27',
};
const VERSION_DATES_SINCE = `CASE c.appId ${Object.entries(VERSION_DATES).map(([appId, since]) => `WHEN '${appId}' THEN unixepoch('${since}')`).join(' ')} END`;
/**
 * The code for a CustomContent row `c`, or NULL when the ownership of the row and all its versions is proven. Only a save
 * writes savedCloudId (migration 0053), so a cloudId that was filled in later does not pass. A version from an older
 * release has none and needs the creation date.
 */
const REASON = `CASE
  WHEN EXISTS (SELECT 1 FROM DiagramAudience a WHERE a.customContentId = c.contentId AND a.forgeAppId = c.appId AND a.cloudId <> c.cloudId) THEN 'audience-differs'
  WHEN (unixepoch(c.createdAt) >= ${VERSION_DATES_SINCE}) IS NOT TRUE THEN 'no-version-dates'
  WHEN c.savedCloudId IS NOT c.cloudId THEN 'cloudid-not-saved'
  WHEN EXISTS (SELECT 1 FROM CustomContentVersion v WHERE v.contentId = c.contentId AND v.appId = c.appId AND v.savedCloudId <> c.cloudId) THEN 'version-site-differs'
  WHEN EXISTS (SELECT 1 FROM CustomContentVersion v WHERE v.contentId = c.contentId AND v.appId = c.appId AND v.savedCloudId IS NULL AND v.createdAt <> c.createdAt) THEN 'version-date-differs'
END`;
const proven = (columns) => `(SELECT ${columns} FROM CustomContent c WHERE c.cloudId = ?1 AND ${REASON} IS NULL)`;

/** `{ code: { diagrams, versions } }` as JSON: the diagrams of `?1` that stay, and their versions. */
export const EXCLUDED = `(SELECT json_group_object(reason, json_object('diagrams', diagrams, 'versions', versions)) FROM (
  SELECT reason, count(*) AS diagrams, sum(versions) AS versions FROM (
    SELECT ${REASON} AS reason, (SELECT count(*) FROM CustomContentVersion v WHERE v.contentId = c.contentId AND v.appId = c.appId) AS versions
    FROM CustomContent c WHERE c.cloudId = ?1
  ) WHERE reason IS NOT NULL GROUP BY reason
))`;

/**
 * Counts the diagrams of all sites that have no cloudId. It reads their index entries only, about 60,000, and no table
 * row. INDEXED BY makes the statement fail when the index is missing; without it SQLite would read the whole table.
 */
export const WITHOUT_SITE = 'SELECT count(*) AS diagrams FROM CustomContent INDEXED BY idx_custom_content_cloud_id WHERE cloudId IS NULL';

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
  // Each DELETE checks the proof again, so a record that appears after the count still counts.
  table('CustomContentVersion', `(contentId, appId) IN ${proven('contentId, appId')}`),
  table('CustomContent', `rowid IN ${proven('rowid')}`),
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

/** Data that names a site only by its domain. A domain can change hands, so this is counted for a person, never deleted. */
export const BY_DOMAIN = [
  objects('kv', 'confluence_plugin_features', 'macro counts (domain)', (domain) => `metrics:${domain}:`),
  key('KV_FEATURE_FLAGS', 'first email', (domain) => `first-touch:site:${host(domain)}`),
  key('KV_FEATURE_FLAGS', 'insert hint', (domain) => `insert-hint:site:${domain}`),
  key('KV_FEATURE_FLAGS', 'welcome pilot', (domain) => `welcome:pilot:v1:${domain}`),
  table('ClientInstallation', ON_DOMAIN),
  table('AnalyticsDailyCsat', ON_DOMAIN),
  table('MacroIconRequest', ON_DOMAIN),
];

/** Tables the tool leaves alone, with the reason. A new table must join this list, BY_DOMAIN or TARGETS. */
export const NOT_DELETED = {
  AnalyticsEventFact: 'cloudId has no index in this very large table; a daily job deletes rows after 45 days',
  AnalyticsDailyEventSummary: 'domain only, and no index on it in a table of 148,000 rows; nothing was added since 2026-05-16',
  AnalyticsWeeklyClientActivity: 'totals over all sites',
  AnalyticsSavedQuery: 'our own report settings',
  AppInstance: 'the only link from CustomContent rows without a cloudId to a domain (Connect era)',
  ConnectSiteProof: 'nothing writes it yet; the tool that fills it must move it to TARGETS',
  DiagramLikes: 'a user and a content id, no site (Connect era)',
  ForgeApp: 'our own apps',
  MacroDashboardFirstIngest: 'one date per product',
  McpRenderRate: 'keyed by a hashed caller address, no site',
  McpRenderUntracked: 'totals over all sites',
  AgentLinkOAuthRefreshChain: 'belongs to a user, no site; expires',
  AgentLinkOAuthRefreshToken: 'belongs to a user, no site; expires',
};
