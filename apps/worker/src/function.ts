/**
 * Neon Function entry point. Neon's schedule triggers POST here (see neon.ts);
 * each delivery runs one check. Anything that isn't a genuine trigger delivery is refused,
 * because a function URL is public.
 *
 * Schema migrations are NOT run here (the bundle has no migrations folder): run
 * `pnpm migrate` from your laptop before deploying a change that adds one.
 */
import { connect, type DbHandle } from "@bahria-alerts/db";
import { attachDatabasePool } from "@neon/functions";
import { parseTriggerDelivery } from "@neon/functions/triggers";
import { buildDeps, runExclusive } from "./deps.js";
import { loadEnv } from "./env.js";
import { consoleLogger as log } from "./logger.js";

let handle: DbHandle | undefined;

/** The trigger whose runs only look for new attendance marks. Must match neon.ts. */
export const WATCH_TRIGGER = "checks-watch";

function database(databaseUrl: string): DbHandle {
  if (!handle) {
    handle = connect(databaseUrl);
    if (handle.pool) attachDatabasePool(handle.pool);
  }
  return handle;
}

export async function handleRequest(request: Request, run = runScheduledCheck): Promise<Response> {
  if (request.method !== "POST") return new Response("Not found", { status: 404 });
  const parsed = await parseTriggerDelivery(request);
  if (!parsed.ok) return new Response("Forbidden", { status: parsed.error === "invalid_body" ? 400 : 401 });
  if (parsed.invocation.type !== "schedule") return new Response("Ignored", { status: 202 });
  return run(parsed.invocation.trigger.name);
}

async function runScheduledCheck(triggerName: string): Promise<Response> {
  try {
    const env = loadEnv();
    const deps = await buildDeps(env, database(env.DATABASE_URL), log);
    log.info(`Scheduled check (${triggerName})`);
    // The extra runs between the regular ones only do the mark watch (see neon.ts).
    const result = await runExclusive(deps, triggerName === WATCH_TRIGGER ? "watch" : "full");
    return Response.json(result ? { status: result.status, errorCode: result.errorCode, ...result.stats } : { status: "skipped", reason: "already_running" });
  } catch (err) {
    // Settings or database problems. Logged without values; visible with `neon functions logs checker`.
    log.error("Scheduled check could not start", { message: (err as Error).message });
    return Response.json({ status: "error" }, { status: 500 });
  }
}

export default { fetch: (request: Request) => handleRequest(request) };
