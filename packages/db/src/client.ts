import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import * as schema from "./schema.js";

/** Driver-independent database type: works for node-postgres in production and PGlite in tests. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export const MIGRATIONS_FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");

export interface DbHandle {
  db: Db;
  /** The underlying node-postgres pool (absent for in-memory test databases). */
  pool?: pg.Pool;
  migrate(): Promise<void>;
  close(): Promise<void>;
}

const poolFor = (url: string, max: number) => {
  const local = /localhost|127\.0\.0\.1/.test(url) || /sslmode=disable/.test(url);
  // Pin today's strict behaviour (verify the server certificate) and silence pg's warning.
  const connectionString = local ? url : url.replace(/sslmode=(prefer|require|verify-ca)/, "sslmode=verify-full");
  return new pg.Pool({ connectionString, max, ...(local ? {} : { ssl: true }) });
};

/**
 * `databaseUrl` carries normal query traffic (on Neon: the pooled "-pooler" URL).
 * `migrationUrl` is used only for schema migrations, which need a direct connection
 * (on Neon: DATABASE_URL_UNPOOLED). When omitted, migrations run over `databaseUrl`.
 */
export function connect(databaseUrl: string, opts: { migrationUrl?: string | undefined } = {}): DbHandle {
  const pool = poolFor(databaseUrl, 3);
  const db = drizzle(pool, { schema });
  return {
    db: db as unknown as Db,
    pool,
    migrate: async () => {
      if (!opts.migrationUrl || opts.migrationUrl === databaseUrl) return migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
      const direct = poolFor(opts.migrationUrl, 1);
      try {
        await migrate(drizzle(direct, { schema }), { migrationsFolder: MIGRATIONS_FOLDER });
      } finally {
        await direct.end();
      }
    },
    close: () => pool.end(),
  };
}
