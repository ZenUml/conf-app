/** Reads the D1 rows that identify sites: read only, in small pages along the primary key, and all or nothing. */

const TABLES = [
  { table: 'AtlassianInstance', key: 'cloudId', columns: 'cloudId, clientDomain, NULL AS installationId, NULL AS createdAt, NULL AS installedAt' },
  // SQLite reads the two date formats of createdAt; installedAt is null for any other.
  { table: 'ForgeInstallation', key: 'installationId', columns: 'cloudId, clientDomain, installationId, createdAt, unixepoch(createdAt) AS installedAt' },
];

const pageOf = ({ table, key, columns }) => `SELECT ${key} AS k, ${columns} FROM ${table} WHERE ${key} > ?1 ORDER BY ${key} LIMIT ?2`;
const PROVEN = 'SELECT DISTINCT cloudId AS k FROM ConnectSiteProof WHERE revokedAt IS NULL AND cloudId > ?1 ORDER BY cloudId LIMIT ?2';

/** The two tables have a few thousand rows. A read far above that is a mistake, and a long read stops D1 for all customers. */
const LIMITS = { pageSize: 500, maxPages: 60, maxRowsRead: 60_000, timeout: 10_000, pause: 0 };
/** D1 counts the index entry and the row. More than this per requested row means that it does not follow the key. */
const ROWS_READ_PER_ROW = 4;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** `code` and `message` never have a row value or the text of the database, so they can go into a log. `cause` can. */
export class ReadStopped extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'ReadStopped';
    this.code = code;
  }
}

async function within(timeout, table, work) {
  let timer;
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new ReadStopped('timeout', `${table}: a page took more than ${timeout} ms.`)), timeout);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function readPage(statement, last, { table, pageSize, timeout }) {
  let answer;
  try {
    answer = await within(timeout, table, statement.bind(last, pageSize).all());
  } catch (error) {
    if (error instanceof ReadStopped) throw error;
    throw new ReadStopped('read-failed', `${table}: a page could not be read.`, { cause: error });
  }
  if (!Array.isArray(answer?.results)) throw new ReadStopped('read-failed', `${table}: a page has no result list.`);
  const { results, meta } = answer;
  let previous = last;
  for (const { k } of results) {
    if (typeof k !== 'string' || Buffer.compare(Buffer.from(k), Buffer.from(previous)) <= 0) {
      throw new ReadStopped('key-not-advancing', `${table}: the primary key does not advance.`);
    }
    previous = k;
  }
  const rowsRead = meta?.rows_read ?? results.length;
  if (rowsRead > pageSize * ROWS_READ_PER_ROW) throw new ReadStopped('reads-too-much', `${table}: one page read ${rowsRead} rows for at most ${pageSize}.`);
  return { results, rowsRead, last: previous };
}

/**
 * `{ records, withoutCloudId, pages, rowsRead }`; `records` is `cloudId => rows`. Throws ReadStopped when any page fails or a
 * limit is reached, so nobody can take half a list for all sites. It does not retry: the next run starts again.
 */
export async function readSiteRecords(db, options = {}) {
  const { pageSize, maxPages, maxRowsRead, timeout, pause, sleep = wait } = { ...LIMITS, ...options };
  const records = new Map();
  let withoutCloudId = 0;
  let pages = 0;
  let rowsRead = 0;
  for (const source of TABLES) {
    const { table } = source;
    const statement = db.prepare(pageOf(source));
    // Only an empty page ends a table: a short one can be a cut answer.
    for (let last = '', more = true; more;) {
      if (pages >= maxPages) throw new ReadStopped('too-many-pages', `${table}: not finished after ${maxPages} pages.`);
      if (pause > 0 && pages > 0) await sleep(pause);
      const page = await readPage(statement, last, { table, pageSize, timeout });
      pages += 1;
      rowsRead += page.rowsRead;
      if (rowsRead > maxRowsRead) throw new ReadStopped('reads-too-much', `${table}: more than ${maxRowsRead} rows read.`);
      for (const row of page.results) {
        if (row.cloudId) records.set(row.cloudId, [...records.get(row.cloudId) ?? [], row]);
        else withoutCloudId += 1;
      }
      last = page.last;
      more = page.results.length > 0;
    }
  }
  return { records, withoutCloudId, pages, rowsRead };
}

/** The cloudIds with a valid proof for old Connect diagrams. The table has a few hundred rows, so one page is enough. */
export async function readProvenSites(db, options = {}) {
  const { pageSize, timeout } = { ...LIMITS, ...options };
  const statement = db.prepare(PROVEN);
  const { results } = await readPage(statement, '', { table: 'ConnectSiteProof', pageSize, timeout });
  if (results.length === pageSize) throw new ReadStopped('too-many-pages', 'ConnectSiteProof: more sites than one page.');
  return new Set(results.map(({ k }) => k));
}

/** Asks the database, without reading a row, if each page really starts at its key. Else a small LIMIT can hide a full read. */
async function requireKeyReads(db, { timeout }) {
  for (const [table, sql] of [...TABLES.map((source) => [source.table, pageOf(source)]), ['ConnectSiteProof', PROVEN]]) {
    let steps;
    try {
      ({ results: steps } = await within(timeout, table, db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind('', 1).all()));
    } catch (error) {
      if (error instanceof ReadStopped) throw error;
      throw new ReadStopped('read-failed', `${table}: the plan could not be read.`, { cause: error });
    }
    const details = Array.isArray(steps) ? steps.map(({ detail }) => String(detail)) : [];
    if (!details.some((detail) => /^SEARCH \w+ USING .*INDEX .*>\?\)/.test(detail)) || details.some((detail) => /^SCAN |TEMP B-TREE/.test(detail))) {
      throw new ReadStopped('not-by-key', `${table}: the database would not read along the key.`);
    }
  }
}

/** Both reads for a report: `{ status: 'read', ... }`, or `{ status: 'unknown', code }`. Never a part, never zero instead of unknown. */
export async function readInventory(db, options) {
  const safe = selectOnly(db);
  try {
    await requireKeyReads(safe, { ...LIMITS, ...options });
    return { status: 'read', ...await readSiteRecords(safe, options), proven: await readProvenSites(safe, options) };
  } catch (error) {
    if (error instanceof ReadStopped) return { status: 'unknown', code: error.code, message: error.message };
    throw error;
  }
}

/** A database that can only run one SELECT. The token must be read-only too; this catches a mistake before it is sent. */
export function selectOnly(db) {
  return {
    prepare(sql) {
      if (!/^\s*(EXPLAIN QUERY PLAN )?SELECT\b/i.test(sql) || sql.includes(';')) throw new ReadStopped('not-a-select', 'Only one SELECT is allowed here.');
      const bound = (...params) => {
        const statement = db.prepare(sql).bind(...params);
        return { all: () => statement.all() };
      };
      return { bind: bound };
    },
  };
}
