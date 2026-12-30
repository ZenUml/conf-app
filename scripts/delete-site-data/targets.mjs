import { RULE } from '../connect-diagram-sites/plan.mjs';

/**
 * Where one site's data is, and how its cloudId finds it. Order matters: rows that are found through a parent come
 * before the parent, and the tables that identify the site come last, so an interrupted run can start again.
 * `?1` is the cloudId, in BY_DOMAIN the domain. `key` names the primary key of a table WITHOUT ROWID. `label`
 * is the name in counts and records when a table is in the list twice. `identity` marks the last tables.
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
  'backfill-audience-differs': 'the site was proven later, but another site viewed a diagram of the same installation',
  'backfill-version-site-differs': 'the site was proven later, but another site saved a version of a diagram of the same installation',
  'backfill-not-reviewed': 'the site was proven later, but no plan of the last 3 days with the current rule confirms it; review it again',
  'backfill-saved': 'the site was proven later for old Connect diagrams, but a save wrote this row',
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
 * Old Connect diagrams `c` whose installation has a valid proof `p` for `?1` (scripts/connect-diagram-sites). All diagrams
 * and versions of a numeric appId come from one installation, so VERSION_DATES does not apply. A row that names a site is
 * not in here: no Connect save wrote one.
 */
const BACKFILLED = `FROM ConnectSiteProof p CROSS JOIN CustomContent c INDEXED BY idx_custom_content_cloud_id ON c.cloudId IS NULL AND c.appId = p.appId
  WHERE p.cloudId = ?1 AND p.revokedAt IS NULL`;
/** The installations with a diagram for which `evidence` is true. */
const installationsWith = (evidence) => `(SELECT p.appId ${BACKFILLED} AND EXISTS (${evidence}))`;
/**
 * Evidence against the proof, read again by each statement. One view at another site, or one version that another site
 * saved, stops the whole installation. A proof can become wrong, so a plan must have confirmed it in the last 3 days.
 */
const BACKFILLED_REASON = `CASE
  WHEN p.appId IN ${installationsWith('SELECT 1 FROM DiagramAudience a WHERE a.customContentId = c.contentId AND a.cloudId <> ?1')} THEN 'backfill-audience-differs'
  WHEN p.appId IN ${installationsWith('SELECT 1 FROM CustomContentVersion v WHERE v.contentId = c.contentId AND v.appId = c.appId AND v.savedCloudId <> ?1')} THEN 'backfill-version-site-differs'
  WHEN c.savedCloudId IS NOT NULL THEN 'backfill-saved'
  WHEN (p.rule = '${RULE}' AND unixepoch(p.reviewedAt) BETWEEN unixepoch('now', '-3 days') AND unixepoch('now')) IS NOT TRUE THEN 'backfill-not-reviewed'
END`;
const provenLater = (columns) => `(SELECT ${columns} ${BACKFILLED} AND ${BACKFILLED_REASON} IS NULL)`;

/** Like EXCLUDED, for the diagrams whose site was proven later. */
export const EXCLUDED_BACKFILLED = `(SELECT json_group_object(reason, json_object('diagrams', diagrams, 'versions', versions)) FROM (
  SELECT reason, count(*) AS diagrams, sum(versions) AS versions FROM (
    SELECT ${BACKFILLED_REASON} AS reason, (SELECT count(*) FROM CustomContentVersion v WHERE v.contentId = c.contentId AND v.appId = c.appId) AS versions
    ${BACKFILLED}
  ) WHERE reason IS NOT NULL GROUP BY reason
))`;

/**
 * Counts the diagrams of all sites that have no cloudId and no valid proof. It reads their index entries only, about 60,000, and no table
 * row. INDEXED BY makes the statement fail when the index is missing; without it SQLite would read the whole table.
 */
export const WITHOUT_SITE = 'SELECT count(*) AS diagrams FROM CustomContent INDEXED BY idx_custom_content_cloud_id WHERE cloudId IS NULL AND appId NOT IN (SELECT appId FROM ConnectSiteProof WHERE revokedAt IS NULL)';

export const TARGETS = [
  objects('r2', 'EVENT_BUCKET', 'page snapshots', (id) => `page-snapshots/${id}/`),
  ...PRODUCTS.map((product) => objects('r2', 'MACRO_COUNT_SNAPSHOT_BUCKET', `macro counts (${product})`, (id) => `macro-count/v1/${product}/${id}/`)),
  objects('kv', 'SPACE_LICENSE_KV', 'space licenses', (id) => `license:${id}:`),
  objects('kv', 'KV_FEATURE_FLAGS', 'paywall policy', (id) => `paywall-enforcement:policy:${id}`),
  objects('kv', 'KV_FEATURE_FLAGS', 'Fullscreen policy', (id) => `fullscreen-recovery:policy:${id}`),
  objects('kv', 'KV_FEATURE_FLAGS', 'inactive Lite license', (id) => `lite-licence-inactive:${id}`),
  objects('kv', 'KV_FEATURE_FLAGS', 'Lite title links', (id) => `byline-links:${id}`),
  objects('kv', 'KV_FEATURE_FLAGS', 'Full license notice', (id) => `license-notice:${FULL_APP_ID}:production:${id}`),
  objects('kv', 'OAUTH_GRANT_KV', 'Agent Link macro identity', (id) => `agent-link:macro-identity:${id}`),

  { kind: 'kv-list', store: 'SPACE_LICENSE_KV', name: 'license index', key: 'license-index' },
  // Each DELETE checks the proof again, so a record that appears after the count still counts.
  table('CustomContentVersion', `(contentId, appId) IN ${proven('contentId, appId')}`),
  table('CustomContent', `rowid IN ${proven('rowid')}`),
  { ...table('CustomContentVersion', `(contentId, appId) IN ${provenLater('c.contentId, c.appId')}`), label: 'CustomContentVersion (backfilled)' },
  { ...table('CustomContent', `rowid IN ${provenLater('c.rowid')}`), label: 'CustomContent (backfilled)' },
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
  table('BylineLinksLog'),

  // Stays until its diagrams are gone: without it no later run finds them. A revoked row stays for good, so that no later
  // run records the same site again; it has the appId and the cloudId, and nothing that the customer wrote.
  { ...table('ConnectSiteProof', 'cloudId = ?1 AND revokedAt IS NULL'), identity: true },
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
  DiagramLikes: 'a user and a content id, no site (Connect era)',
  ForgeApp: 'our own apps',
  MacroDashboardFirstIngest: 'one date per product',
  McpRenderRate: 'keyed by a hashed caller address, no site',
  McpRenderUntracked: 'totals over all sites',
  AgentLinkOAuthRefreshChain: 'belongs to a user, no site; expires',
  AgentLinkOAuthRefreshToken: 'belongs to a user, no site; expires',
};
