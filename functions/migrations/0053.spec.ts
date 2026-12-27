import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const DIR = resolve(process.cwd(), 'functions/migrations');
const NAME = '0053_saved_cloud_id.sql';
const statements = (file: string) => readFileSync(resolve(DIR, file), 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);

describe('0053_saved_cloud_id', () => {
  it('only adds two nullable columns: no table rebuild, no index build, no fill', () => {
    expect(statements(NAME)).toEqual([
      'ALTER TABLE CustomContent ADD COLUMN savedCloudId TEXT',
      'ALTER TABLE CustomContentVersion ADD COLUMN savedCloudId TEXT',
    ]);
  });

  it('leaves old rows not proven, also when they have a cloudId', () => {
    const db = new DatabaseSync(':memory:');
    const files = readdirSync(DIR).filter((file) => file.endsWith('.sql')).sort();
    for (const file of files.filter((file) => file < NAME)) db.exec(readFileSync(resolve(DIR, file), 'utf8'));
    db.exec(`INSERT INTO CustomContent (contentId, type, latestVersionNumber, body, createdAt, appId, spaceId, cloudId) VALUES ('1', 't', 1, 'x', 'd', 'app', '7', 'cloud-1');
      INSERT INTO CustomContentVersion (contentId, body, authorId, createdAt, versionNumber, appId) VALUES ('1', 'x', 'u', 'd', 1, 'app')`);
    for (const file of files.filter((file) => file >= NAME)) db.exec(readFileSync(resolve(DIR, file), 'utf8'));
    for (const table of ['CustomContent', 'CustomContentVersion']) expect(db.prepare(`SELECT savedCloudId FROM ${table}`).get()?.savedCloudId).toBeNull();
  });

  it('is the only migration that names the column: only a save may write it', () => {
    expect(readdirSync(DIR).filter((file) => file.endsWith('.sql') && statements(file).join().includes('savedCloudId'))).toEqual([NAME]);
  });
});
