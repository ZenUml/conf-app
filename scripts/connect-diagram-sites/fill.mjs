/**
 * Records the sites of a plan in ConnectSiteProof, one row for each old installation, checks them, and takes them back.
 *
 * CustomContent does not change: its cloudId and savedCloudId hold only what a save wrote. `clearColumn` empties the
 * cloudId that the first trial of this tool wrote there, before the table existed.
 */
import { careful } from './careful.mjs';
import { CLOUD_ID, requireConnectApp, RULE } from './plan.mjs';

const DAY = 86_400_000;
const PAUSE = 2000;
const INDEXED = 'CustomContent INDEXED BY idx_custom_content_cloud_id';
const COUNTS = `(SELECT count(*) FROM ${INDEXED} WHERE cloudId IS NULL AND appId = ?1) AS empty, (SELECT count(*) FROM ${INDEXED} WHERE cloudId = ?2 AND appId = ?1) AS filled`;
const COUNT = `SELECT ${COUNTS}`;
const COUNT_AND_VIEWS = `SELECT ${COUNTS}, (SELECT count(DISTINCT c.contentId) FROM CustomContent c INDEXED BY idx_custom_content_cloud_id
  CROSS JOIN DiagramAudience a INDEXED BY idx_diagram_audience_content
  WHERE c.cloudId IS NULL AND c.appId = ?1 AND a.customContentId = c.contentId AND a.cloudId <> ?2) AS viewedElsewhere`;
const VALID = 'SELECT cloudId FROM ConnectSiteProof WHERE appId = ?1 AND revokedAt IS NULL';
const ALL_VALID = 'SELECT appId, cloudId, diagrams, batch FROM ConnectSiteProof WHERE revokedAt IS NULL ORDER BY appId';
const ADD = 'INSERT INTO ConnectSiteProof (appId, cloudId, diagrams, rule, proof, evidenceAt, batch) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING 1';
const OF_BATCH = 'batch = ?1 AND (?2 IS NULL OR appId = ?2) AND revokedAt IS NULL';
const CLEAR = `UPDATE CustomContent SET cloudId = NULL WHERE savedCloudId IS NULL AND rowid IN (SELECT rowid FROM ${INDEXED} WHERE cloudId = ?2 AND appId = ?1 LIMIT ?3) RETURNING 1`;

const sum = (rows) => rows.reduce((total, { diagrams }) => total + diagrams, 0);

function requireInstall({ appId, cloudId }) {
  requireConnectApp(appId);
  if (!CLOUD_ID.test(cloudId)) throw new Error('A cloudId is damaged.');
}

/**
 * Records all installations in the plan, or `appIds`, that have no valid proof yet; together they have at most
 * `maxDiagrams` diagrams. An installation whose number of diagrams is not the one in the plan stops the run.
 */
export async function fill({ db, plan, appIds, maxDiagrams, execute = false, clock = Date.now, sleep }) {
  plan.fills.forEach(requireInstall);
  const fills = plan.fills.filter(({ appId }) => !appIds || appIds.includes(appId));
  if (appIds && fills.length !== new Set(appIds).size) throw new Error('An installation is not in the plan.');
  if (!execute) return { executed: false, installs: fills.length, diagrams: sum(fills) };
  if (!(clock() - Date.parse(plan.collectedAt) <= DAY)) throw new Error('The evidence of the plan is older than a day. Collect it again.');
  const run = careful(db, { pause: PAUSE, clock, sleep });
  const result = { executed: true, batch: new Date(clock()).toISOString(), installs: 0, diagrams: 0 };
  for (const { appId, cloudId, diagrams, proof } of fills) {
    const [valid] = await run(VALID, [appId]);
    if (valid && valid.cloudId !== cloudId) throw new Error(`Installation ${appId} has a valid proof for another site.`);
    if (valid) continue;
    const [{ empty, filled }] = await run(COUNT, [appId, cloudId]);
    if (empty + filled !== diagrams) throw new Error(`Installation ${appId} has ${empty + filled} diagrams, the plan ${diagrams}. Collect the evidence again.`);
    if (result.diagrams + diagrams > maxDiagrams) return { ...result, stopped: `The limit of ${maxDiagrams} diagrams is reached.` };
    await run(ADD, [appId, cloudId, diagrams, RULE, proof.join(','), plan.collectedAt, result.batch]);
    result.installs += 1;
    result.diagrams += diagrams;
  }
  return result;
}

/** Marks the proofs of one batch, or of one installation in it, as revoked. Without `execute` it only counts them. */
export async function undo({ db, batch, appId = null, execute = false, clock = Date.now, sleep }) {
  if (!batch) throw new Error('Name the run with --batch.');
  const run = careful(db, { pause: PAUSE, clock, sleep });
  const rows = execute
    ? await run(`UPDATE ConnectSiteProof SET revokedAt = ?3 WHERE ${OF_BATCH} RETURNING diagrams`, [batch, appId, new Date(clock()).toISOString()])
    : await run(`SELECT diagrams FROM ConnectSiteProof WHERE ${OF_BATCH}`, [batch, appId]);
  return { executed: execute, installs: rows.length, diagrams: sum(rows) };
}

/** Compares each valid proof with the diagrams of its installation now. A view at another site contradicts the proof. */
export async function check({ db, clock = Date.now, sleep }) {
  const run = careful(db, { pause: PAUSE, clock, sleep });
  const installs = [];
  for (const { appId, cloudId, diagrams: expected, batch } of await run(ALL_VALID, [])) {
    const [{ empty, filled, viewedElsewhere }] = await run(COUNT_AND_VIEWS, [appId, cloudId]);
    installs.push({ appId, batch, expected, empty, filled, viewedElsewhere });
  }
  return { ok: installs.every(({ expected, empty, filled, viewedElsewhere }) => empty + filled === expected && viewedElsewhere === 0), installs };
}

/** Empties the cloudId of the rows that the first trial filled. `lines` is the record of the trial. Always counts at the end. */
export async function clearColumn({ db, lines, record, appId: only, execute = false, batchSize = 50, clock = Date.now, sleep }) {
  const trial = lines.filter(({ event, appId }) => event === 'started' && (only === undefined || appId === only));
  trial.forEach(requireInstall);
  const run = careful(db, { pause: PAUSE, clock, sleep });
  const installs = [];
  for (const { appId, cloudId, diagrams: expected } of trial) {
    for (let left = execute; left;) {
      const { length } = await run(CLEAR, [appId, cloudId, batchSize], (rows) => {
        if (rows.length > 0) record({ at: new Date(clock()).toISOString(), event: 'cleared', appId, rows: rows.length });
      });
      left = length > 0;
    }
    const [{ empty, filled }] = await run(COUNT, [appId, cloudId]);
    installs.push({ appId, expected, filled, empty });
  }
  return { executed: execute, installs };
}
