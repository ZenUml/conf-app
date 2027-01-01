import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const DIR = resolve(process.cwd(), 'functions/migrations');
const NAME = '0055_connect_site_proof.sql';
const read = (file: string) => readFileSync(resolve(DIR, file), 'utf8');

describe('0055_connect_site_proof', () => {
  let db: InstanceType<typeof DatabaseSync>;
  const schema = () => db.prepare("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const add = (appId: number | string, batch: string, revokedAt: string | null = null) => db
    .prepare("INSERT INTO ConnectSiteProof (appId, cloudId, diagrams, rule, proof, evidenceAt, batch, revokedAt) VALUES (?, 'site', 1, 'rule', 'license', 'd', ?, ?)")
    .run(appId, batch, revokedAt);

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    for (const file of readdirSync(DIR).filter((file) => file.endsWith('.sql') && file < NAME).sort()) db.exec(read(file));
  });

  it('only adds an empty table with two indexes, also when it runs twice', () => {
    const before = schema();
    db.exec(read(NAME));
    db.exec(read(NAME));
    const names = before.map(({ name }) => name);
    expect(schema().filter(({ name }) => names.includes(name))).toEqual(before);
    expect(schema().map(({ name }) => name).filter((name) => !names.includes(name)))
      .toEqual(['ConnectSiteProof', 'idx_connect_site_proof_cloud', 'idx_connect_site_proof_valid']);
    expect(db.prepare('SELECT count(*) AS n FROM ConnectSiteProof').get()?.n).toBe(0);
  });

  it('takes one valid proof for each installation, keeps the revoked ones, and refuses the ID of a Forge app', () => {
    db.exec(read(NAME));
    add(7, 'first', 'revoked');
    add(7, 'second');
    expect(() => add(7, 'third')).toThrow('UNIQUE');
    add(8, 'second');
    expect(() => add('8ad26115-211f-4216-971b-0540f606303d', 'second')).toThrow('CHECK');
  });
});
