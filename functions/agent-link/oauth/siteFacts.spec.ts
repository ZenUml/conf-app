import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearSiteFactsCache, siteFactsFor } from './siteFacts';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

const LITE_APP = '8ad26115-211f-4216-971b-0540f606303d';
const FULL_APP = 'd9e4002b-120b-426b-834b-402a4a5adce7';
const CLOUD = '1b718edc-4806-4fb9-8481-6c3c7cc4c4dc';

/** The two tables siteFacts.ts reads, with the columns production has. */
function d1(rows: { atlassian?: [string, string][]; forge?: [string | null, string | null, string, string?][] }) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE AtlassianInstance (cloudId TEXT PRIMARY KEY, clientDomain TEXT);
    CREATE TABLE ForgeInstallation (installationId TEXT PRIMARY KEY, context TEXT NOT NULL, appId TEXT NOT NULL,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, cloudId TEXT, clientDomain TEXT)`);
  for (const [cloudId, domain] of rows.atlassian ?? []) {
    db.prepare('INSERT INTO AtlassianInstance VALUES (?, ?)').run(cloudId, domain);
  }
  (rows.forge ?? []).forEach(([cloudId, domain, appId, context], i) => {
    db.prepare('INSERT INTO ForgeInstallation (installationId, context, appId, cloudId, clientDomain) VALUES (?, ?, ?, ?, ?)')
      .run(`i-${i}`, context ?? 'backfill:x', appId, cloudId, domain);
  });
  return {
    prepare: (sql: string) => ({
      bind: (...values: unknown[]) => ({
        first: async () => (db.prepare(sql).get(...(values as never[])) as unknown) ?? null,
      }),
    }),
  };
}

describe('siteFactsFor', () => {
  beforeEach(() => clearSiteFactsCache());

  it('reads the variant from installs recorded by cloud id', async () => {
    const db = d1({ atlassian: [[CLOUD, 'acme.atlassian.net']], forge: [[CLOUD, 'acme', FULL_APP]] });
    expect(await siteFactsFor(db, CLOUD)).toEqual({ clientDomain: 'acme', appVariant: 'full' });
  });

  it('matches a backfilled install that has a domain but no cloud id', async () => {
    // Production 2026-12-07: the site's only ForgeInstallation row is a
    // `backfill` row with cloudId NULL, so the lookup said 'unknown'.
    const db = d1({ atlassian: [[CLOUD, 'acme.atlassian.net']], forge: [[null, 'acme', LITE_APP], [null, 'other', FULL_APP]] });
    expect(await siteFactsFor(db, CLOUD)).toEqual({ clientDomain: 'acme', appVariant: 'lite' });
  });

  it('uses the domain the caller knows when D1 has no instance row', async () => {
    const db = d1({ forge: [[null, 'ACME.atlassian.net', LITE_APP]] });
    expect(await siteFactsFor(db, CLOUD, 'https://acme.atlassian.net')).toEqual({ clientDomain: 'acme', appVariant: 'lite' });
  });

  it('does not match another site whose row has a cloud id', async () => {
    const db = d1({ atlassian: [[CLOUD, 'acme.atlassian.net']], forge: [['other-cloud', 'acme', LITE_APP]] });
    expect(await siteFactsFor(db, CLOUD)).toEqual({ clientDomain: 'acme', appVariant: 'unknown' });
  });

  it('says unknown with no site at all', async () => {
    expect(await siteFactsFor(d1({}), CLOUD)).toEqual({ clientDomain: undefined, appVariant: 'unknown' });
    expect(await siteFactsFor(d1({}), undefined)).toEqual({ clientDomain: undefined, appVariant: 'unknown' });
  });
});
