/**
 * Writes the sites of a plan to CustomContent.cloudId in small batches, checks them, and takes them back.
 *
 * Only a save writes savedCloudId, and no code writes a cloudId to a row with a numeric appId any more. So a row with a
 * numeric appId, a cloudId and no savedCloudId was filled in by this tool. `undo` needs only the record of appId and cloudId.
 */
import { careful } from './careful.mjs';
import { CLOUD_ID, requireConnectApp } from './plan.mjs';

const DAY = 86_400_000;
const PAUSE = 2000;
const INDEXED = 'CustomContent INDEXED BY idx_custom_content_cloud_id';
const COUNT = `SELECT (SELECT count(*) FROM ${INDEXED} WHERE cloudId IS NULL AND appId = ?1) AS empty, (SELECT count(*) FROM ${INDEXED} WHERE cloudId = ?2 AND appId = ?1) AS filled`;
const FILL = `UPDATE CustomContent SET cloudId = ?2 WHERE savedCloudId IS NULL AND rowid IN (SELECT rowid FROM ${INDEXED} WHERE cloudId IS NULL AND appId = ?1 LIMIT ?3) RETURNING 1`;
const UNDO = `UPDATE CustomContent SET cloudId = NULL WHERE savedCloudId IS NULL AND rowid IN (SELECT rowid FROM ${INDEXED} WHERE cloudId = ?2 AND appId = ?1 LIMIT ?3) RETURNING 1`;

function requireInstall({ appId, cloudId }) {
  requireConnectApp(appId);
  if (!CLOUD_ID.test(cloudId)) throw new Error('A cloudId is damaged.');
}

/** The installations that the record says were started, each once. */
function startedIn(lines) {
  const started = lines.filter(({ event }) => event === 'started');
  started.forEach(requireInstall);
  return [...new Map(started.map(({ appId, cloudId, diagrams }) => [`${appId} ${cloudId}`, { appId, cloudId, diagrams }])).values()];
}

/** Writes at most `maxRows` rows, of all installations in the plan or of `appIds`. An installation whose number of diagrams is not the one in the plan stops the run. */
export async function fill({ db, plan, appIds, record, maxRows, execute = false, batchSize = 50, clock = Date.now, sleep }) {
  plan.fills.forEach(requireInstall);
  const fills = plan.fills.filter(({ appId }) => !appIds || appIds.includes(appId));
  if (appIds && fills.length !== new Set(appIds).size) throw new Error('An installation is not in the plan.');
  if (!execute) return { executed: false, installs: fills.length, rows: fills.reduce((sum, { diagrams }) => sum + diagrams, 0) };
  if (!(clock() - Date.parse(plan.collectedAt) <= DAY)) throw new Error('The evidence of the plan is older than a day. Collect it again.');
  const run = careful(db, { pause: PAUSE, clock, sleep });
  const write = (line) => record({ at: new Date(clock()).toISOString(), ...line });
  const result = { executed: true, installs: 0, rows: 0 };
  for (const { appId, cloudId, diagrams } of fills) {
    const [{ empty, filled }] = await run(COUNT, [appId, cloudId]);
    if (empty + filled !== diagrams) throw new Error(`Installation ${appId} has ${empty + filled} diagrams, the plan ${diagrams}. Collect the evidence again.`);
    if (empty === 0) continue;
    if (result.rows >= maxRows) return { ...result, stopped: `The limit of ${maxRows} rows is reached.` };
    result.installs += 1;
    write({ event: 'started', appId, cloudId, diagrams });
    for (let left = empty; left > 0;) {
      const size = Math.min(batchSize, maxRows - result.rows);
      if (size <= 0) return { ...result, stopped: `The limit of ${maxRows} rows is reached.` };
      const rows = await run(FILL, [appId, cloudId, size], ({ length }) => write({ event: 'filled', appId, rows: length }));
      if (rows.length === 0) throw new Error(`Installation ${appId}: ${left} rows are left and cannot be filled.`);
      left -= rows.length;
      result.rows += rows.length;
    }
  }
  return result;
}

/** Sets cloudId back to NULL for every installation in the record, or for one appId. `lines` is the record. */
export async function undo({ db, lines, record, appId: only, execute = false, batchSize = 50, clock = Date.now, sleep }) {
  const installs = startedIn(lines).filter(({ appId }) => only === undefined || appId === only);
  const rowsOf = (event) => lines.filter((line) => line.event === event && installs.some(({ appId }) => appId === line.appId)).reduce((sum, { rows }) => sum + rows, 0);
  if (!execute) return { executed: false, installs: installs.length, rows: rowsOf('filled') - rowsOf('undone') };
  const run = careful(db, { pause: PAUSE, clock, sleep });
  const result = { executed: true, installs: installs.length, rows: 0 };
  for (const { appId, cloudId } of installs) {
    for (;;) {
      const { length } = await run(UNDO, [appId, cloudId, batchSize], (rows) => {
        if (rows.length > 0) record({ at: new Date(clock()).toISOString(), event: 'undone', appId, rows: rows.length });
      });
      if (length === 0) break;
      result.rows += length;
    }
  }
  return result;
}

/** Counts, from the index alone, what each installation in the record has now. */
export async function check({ db, records, clock = Date.now, sleep }) {
  const run = careful(db, { pause: PAUSE, clock, sleep });
  const installs = [];
  for (const { appId, cloudId, diagrams: expected } of startedIn(records)) {
    const [{ empty, filled }] = await run(COUNT, [appId, cloudId]);
    installs.push({ appId, expected, filled, empty });
  }
  return { ok: installs.every(({ expected, filled, empty }) => filled === expected && empty === 0), installs };
}
