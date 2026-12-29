/**
 * Records the sites of a plan in ConnectSiteProof, one row for each old installation, reviews and checks them, and takes
 * them back.
 *
 * CustomContent does not change: its cloudId and savedCloudId hold only what a save wrote. `clearColumn` empties the
 * cloudId that the first trial of this tool wrote there, before the table existed.
 */
import { careful } from './careful.mjs';
import { startedIn } from './evidence.mjs';
import { CLOUD_ID, requireConnectApp, RULE } from './plan.mjs';

const DAY = 86_400_000;
const PAUSE = 2000;
const INDEXED = 'CustomContent INDEXED BY idx_custom_content_cloud_id';
const COUNTS = `(SELECT count(*) FROM ${INDEXED} WHERE cloudId IS NULL AND appId = ?1) AS empty, (SELECT count(*) FROM ${INDEXED} WHERE cloudId = ?2 AND appId = ?1) AS filled`;
const COUNT = `SELECT ${COUNTS}`;
const COUNT_AND_VIEWS = `SELECT ${COUNTS}, (SELECT count(DISTINCT c.contentId) FROM (SELECT NULL AS cloudId UNION ALL SELECT ?2) s CROSS JOIN CustomContent c INDEXED BY idx_custom_content_cloud_id
  CROSS JOIN DiagramAudience a INDEXED BY idx_diagram_audience_content
  WHERE c.cloudId IS s.cloudId AND c.appId = ?1 AND a.customContentId = c.contentId AND a.cloudId <> ?2) AS viewedElsewhere`;
const ALL_VALID = 'SELECT appId, cloudId, diagrams, rule, batch, reviewedAt FROM ConnectSiteProof WHERE revokedAt IS NULL ORDER BY appId';
const REVOKED = 'SELECT DISTINCT appId, cloudId FROM ConnectSiteProof WHERE revokedAt IS NOT NULL';
const REVIEWED = 'UPDATE ConnectSiteProof SET reviewedAt = ?2, rule = coalesce(?3, rule) WHERE revokedAt IS NULL AND appId IN (SELECT value FROM json_each(?1)) RETURNING 1';
const ADD = 'INSERT INTO ConnectSiteProof (appId, cloudId, diagrams, rule, proof, evidenceAt, reviewedAt, batch) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7) RETURNING 1';
const OF_BATCH = 'batch = ?1 AND (?2 IS NULL OR appId = ?2) AND revokedAt IS NULL';
const TRIAL_ROWS = `FROM ${INDEXED} WHERE cloudId = ?2 AND appId = ?1 AND savedCloudId IS NULL`;
const TRIAL_IDS = `SELECT contentId ${TRIAL_ROWS} ORDER BY contentId`;
const CLEAR = `UPDATE CustomContent SET cloudId = NULL WHERE rowid IN (SELECT rowid ${TRIAL_ROWS} LIMIT ?3) RETURNING 1`;

const sum = (rows) => rows.reduce((total, { diagrams }) => total + diagrams, 0);

function requireInstall({ appId, cloudId }) {
  requireConnectApp(appId);
  if (!CLOUD_ID.test(cloudId)) throw new Error('A cloudId is damaged.');
}

const isOfLastDay = (at, now) => now - Date.parse(at) >= 0 && now - Date.parse(at) <= DAY;

/** The time of the oldest source of the plan. Throws unless each source has a time in the last day. */
function evidenceTime(plan, clock) {
  const sources = ['collectedAt', 'licencesAt', 'installListsAt'].map((name) => [name, plan[name]]);
  for (const [name, at] of sources) {
    if (!isOfLastDay(at, clock())) throw new Error(`The plan needs evidence of the last day, but its ${name} is ${at ?? 'missing'}. Collect the evidence, save a new licence export and new install lists, and plan again.`);
  }
  return new Date(Math.min(...sources.map(([, at]) => Date.parse(at)))).toISOString();
}

/** Why the plan contradicts a valid proof, or undefined when it names the same site. */
function contradiction({ appId, cloudId, diagrams }, { fills, held }) {
  const planned = fills.find((row) => row.appId === appId);
  if (!planned) return held.find((row) => row.appId === appId)?.reason ?? 'not in the plan';
  if (planned.cloudId !== cloudId) return 'another site';
  return planned.diagrams > diagrams ? 'more diagrams' : undefined;
}

/**
 * Compares each valid proof with the plan. With `execute` a proof that the plan confirms gets the time of its evidence as
 * review date, and one that the plan contradicts loses its review date, so the deletion tool stops using it; then it throws.
 * A proof whose diagrams are all deleted is left alone: it stays until its site is finished.
 */
async function reviewWith(run, { plan, evidenceAt, execute }) {
  const valid = await run(ALL_VALID, []);
  const reviews = valid.filter(({ appId }) => !plan.empty.includes(appId)).map(({ appId, batch, ...row }) => ({ appId, batch, reason: contradiction({ appId, ...row }, plan) }));
  const contradicted = reviews.filter(({ reason }) => reason);
  const confirmed = reviews.filter(({ reason }) => !reason);
  if (execute) {
    const set = (rows, at, rule) => run(REVIEWED, [JSON.stringify(rows.map(({ appId }) => appId)), at, rule]);
    if (contradicted.length > 0) await set(contradicted, null, null);
    if (confirmed.length > 0) await set(confirmed, evidenceAt, RULE);
    if (contradicted.length > 0) {
      const list = contradicted.map(({ appId, reason, batch }) => `${appId} (${reason}; batch ${batch})`).join(', ');
      throw new Error(`The plan contradicts the valid proof of these installations: ${list}. The deletion tool does not use these proofs now. Find the reason, then revoke them with undo or plan again.`);
    }
  }
  return { valid, reviewed: confirmed.length, contradicted };
}

/** Reviews each valid proof with a new plan and records nothing new. Without `execute` it only reads. */
export async function review({ db, plan, execute = false, clock = Date.now, sleep }) {
  plan.fills.forEach(requireInstall);
  const evidenceAt = evidenceTime(plan, clock);
  const { reviewed, contradicted } = await reviewWith(careful(db, { pause: PAUSE, clock, sleep }), { plan, evidenceAt, execute });
  return { executed: execute, reviewed, contradicted };
}

/**
 * Reviews all valid proofs, then records all installations in the plan, or `appIds`, that have none yet; together they have
 * at most `maxDiagrams` diagrams. An installation whose number of diagrams is not the one in the plan stops the run.
 * An installation that was revoked for the same site is not recorded again unless `proveAgain` names it.
 */
export async function fill({ db, plan, appIds, proveAgain = [], maxDiagrams, execute = false, clock = Date.now, sleep }) {
  plan.fills.forEach(requireInstall);
  if (proveAgain.some((appId) => !plan.fills.some((row) => row.appId === appId))) throw new Error('An installation to prove again is not in the plan.');
  const fills = plan.fills.filter(({ appId }) => !appIds || appIds.includes(appId));
  if (appIds && fills.length !== new Set(appIds).size) throw new Error('An installation is not in the plan.');
  if (!execute) return { executed: false, installs: fills.length, diagrams: sum(fills) };
  const evidenceAt = evidenceTime(plan, clock);
  const run = careful(db, { pause: PAUSE, clock, sleep });
  const { valid } = await reviewWith(run, { plan, evidenceAt, execute });
  const revoked = await run(REVOKED, []);
  const wasRevoked = ({ appId, cloudId }) => revoked.some((row) => row.appId === appId && row.cloudId === cloudId);
  const result = { executed: true, batch: new Date(clock()).toISOString(), installs: 0, diagrams: 0, revokedBefore: [] };
  for (const { appId, cloudId, diagrams, proof } of fills) {
    if (valid.some((row) => row.appId === appId)) continue;
    if (wasRevoked({ appId, cloudId }) && !proveAgain.includes(appId)) { result.revokedBefore.push(appId); continue; }
    const [{ empty, filled }] = await run(COUNT, [appId, cloudId]);
    if (empty + filled !== diagrams) throw new Error(`Installation ${appId} has ${empty + filled} diagrams, the plan ${diagrams}. Collect the evidence again.`);
    if (result.diagrams + diagrams > maxDiagrams) return { ...result, stopped: `The limit of ${maxDiagrams} diagrams is reached.` };
    await run(ADD, [appId, cloudId, diagrams, RULE, proof, evidenceAt, result.batch]);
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

/**
 * Compares each valid proof with the diagrams of its installation now. A view at another site, or no review date, contradicts
 * the proof. An installation whose diagrams are all deleted is OK.
 */
export async function check({ db, clock = Date.now, sleep }) {
  const run = careful(db, { pause: PAUSE, clock, sleep });
  const installs = [];
  for (const { appId, cloudId, diagrams: expected, batch, reviewedAt } of await run(ALL_VALID, [])) {
    const [{ empty, filled, viewedElsewhere }] = await run(COUNT_AND_VIEWS, [appId, cloudId]);
    installs.push({ appId, batch, reviewedAt, expected, empty, filled, viewedElsewhere });
  }
  return { ok: installs.every(({ reviewedAt, expected, empty, filled, viewedElsewhere }) => empty + filled === 0 || (reviewedAt && empty + filled === expected && viewedElsewhere === 0)), installs };
}

/**
 * Empties the cloudId of the rows that the first trial filled. `lines` is the record of the trial. Each installation needs a
 * valid proof for the same site from a plan of the last day, and `backup` gets its content IDs and cloudId, before
 * the first write. Always counts at the end.
 */
export async function clearColumn({ db, lines, record, backup, appId: only, execute = false, batchSize = 50, clock = Date.now, sleep }) {
  const trial = startedIn(lines).filter(({ appId }) => only === undefined || appId === only);
  trial.forEach(requireInstall);
  const run = careful(db, { pause: PAUSE, clock, sleep });
  const installs = [];
  if (execute) {
    const valid = await run(ALL_VALID, []);
    for (const { appId, cloudId } of trial) {
      const proof = valid.find((row) => row.appId === appId && row.cloudId === cloudId && row.rule === RULE);
      if (!proof || !isOfLastDay(proof.reviewedAt, clock())) throw new Error(`Installation ${appId} has no valid proof for this site from a plan of the last day. Fill it first. Nothing was cleared.`);
    }
    for (const { appId, cloudId } of trial) {
      const contentIds = (await run(TRIAL_IDS, [appId, cloudId])).map(({ contentId }) => contentId);
      if (contentIds.length > 0) backup({ at: new Date(clock()).toISOString(), appId, cloudId, contentIds });
    }
  }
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
