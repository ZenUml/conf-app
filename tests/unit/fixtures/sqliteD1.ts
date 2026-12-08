// A D1-shaped wrapper over in-memory node:sqlite, for specs that need real SQL
// (UPSERT, RETURNING, batch transactions) rather than a stub. Batches run one at
// a time in a transaction, as D1 runs them.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export function sqliteD1(migrations: string[]) {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of migrations) sqlite.exec(readFileSync(resolve(process.cwd(), 'functions/migrations', file), 'utf8'));
  let batchTail: Promise<unknown> = Promise.resolve();
  const statement = (sql: string) => {
    let args: unknown[] = [];
    const self = {
      bind(...values: unknown[]) { args = values; return self; },
      async first<T>() { return (sqlite.prepare(sql).get(...(args as [])) ?? null) as T | null; },
      async all<T>() { return { results: sqlite.prepare(sql).all(...(args as [])) as T[] }; },
    };
    return self;
  };
  const db = {
    prepare: statement,
    async batch(statements: ReturnType<typeof statement>[]) {
      const work = batchTail.then(async () => {
        sqlite.exec('BEGIN');
        try {
          const results = [];
          for (const s of statements) results.push(await s.all());
          sqlite.exec('COMMIT');
          return results;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      });
      batchTail = work.catch(() => undefined);
      return work;
    },
  };
  return { sqlite, db };
}
