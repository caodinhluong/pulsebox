import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

export function createDb(databaseUrl: string) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 15,
  });
  const db = drizzle(pool, { schema });
  return { pool, db };
}

export type PulseBoxDb = ReturnType<typeof createDb>['db'];
export { schema };
