import { schema, type Db } from "@bahria-alerts/db";
import { and, eq, sql } from "drizzle-orm";

const { appState } = schema;
const KEY = "cycle_lease";

/**
 * Makes sure only one check runs at a time, even if a scheduled run and a manual `pnpm once`
 * start together, or a run is still going when the next trigger fires.
 * A lease that isn't released (crash) expires on its own after `ttlMs`.
 * Stored as a row (not a Postgres advisory lock) so it works through Neon's connection pooler.
 */
export async function acquireLease(db: Db, holder: string, now: Date, ttlMs: number): Promise<boolean> {
  const value = { holder, until: new Date(now.getTime() + ttlMs).toISOString() };
  const rows = await db
    .insert(appState)
    .values({ key: KEY, value, updatedAt: now })
    .onConflictDoUpdate({
      target: appState.key,
      set: { value, updatedAt: now },
      setWhere: sql`(${appState.value}->>'until')::timestamptz < ${now.toISOString()}::timestamptz`,
    })
    .returning({ key: appState.key });
  return rows.length > 0;
}

export async function releaseLease(db: Db, holder: string): Promise<void> {
  await db.delete(appState).where(and(eq(appState.key, KEY), sql`${appState.value}->>'holder' = ${holder}`));
}
