import "./load-env.js";
import { connect, schema } from "@bahria-alerts/db";
import { count, desc, eq } from "drizzle-orm";
import { buildDeps, runExclusive } from "./deps.js";
import { loadEnv } from "./env.js";
import { consoleLogger as log } from "./logger.js";
import { nextDelayMs } from "./schedule.js";
import { updateAccount } from "./store.js";

const USAGE = `Usage: pnpm <command>   (inside apps/worker)

  start        Check now, then keep checking on a schedule (every 30 min by day, 2 h overnight)
  once         Run a single check and exit
  status       Show the last runs and what is stored
  resume       Clear the pause on your own account after repeated sign-in failures
  test-email   Send a test email to OWNER_EMAIL`;

async function main() {
  const command = process.argv[2] ?? "help";
  if (!["run", "once", "status", "resume", "test-email"].includes(command)) {
    console.log(USAGE);
    return;
  }

  const env = loadEnv();
  const handle = connect(env.DATABASE_URL, { migrationUrl: env.DATABASE_URL_UNPOOLED });
  await handle.migrate();
  const { db } = handle;
  const deps = await buildDeps(env, handle, log);
  const { owner, mailer } = deps;

  try {
    if (command === "once") {
      const result = await runExclusive(deps);
      process.exitCode = result?.status === "failed" ? 1 : 0;
    } else if (command === "run") {
      log.info(env.RESEND_API_KEY ? "Emails go out through Resend" : "No RESEND_API_KEY: emails are printed here, not sent");
      let stopping = false;
      let wake: (() => void) | undefined;
      for (const signal of ["SIGINT", "SIGTERM"] as const) {
        process.on(signal, () => {
          stopping = true;
          wake?.();
        });
      }
      while (!stopping) {
        await runExclusive(deps);
        if (stopping) break;
        const delay = nextDelayMs(new Date());
        log.info(`Next check in ${Math.round(delay / 60_000)} minutes`);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, delay);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      log.info("Stopped");
    } else if (command === "resume") {
      const now = new Date();
      await updateAccount(db, owner.id, { status: "active", loginFailures: 0, lastErrorCode: null, nextCheckAt: now }, now);
      console.log("✓ Your account is resumed. The next run will try to sign in again.");
    } else if (command === "test-email") {
      await mailer.send({ to: owner.email!, subject: "✅ Bahria Alerts test email", text: "If you can read this, email delivery works.", html: "<p>If you can read this, email delivery works.</p>" });
      console.log(`✓ Test email handed to ${env.RESEND_API_KEY ? "Resend" : "the console (no RESEND_API_KEY set)"} for ${owner.email}`);
    } else {
      const runs = await db.select().from(schema.checkRuns).orderBy(desc(schema.checkRuns.startedAt)).limit(5);
      const [items] = await db.select({ n: count() }).from(schema.items);
      const [pending] = await db.select({ n: count() }).from(schema.deliveries).where(eq(schema.deliveries.status, "pending"));
      const [sent] = await db.select({ n: count() }).from(schema.deliveries).where(eq(schema.deliveries.status, "sent"));
      const accounts = await db.select({ status: schema.portalAccounts.status, n: count() }).from(schema.portalAccounts).groupBy(schema.portalAccounts.status);
      const accountLine = accounts.map((a) => `${a.n} ${a.status}`).join(", ") || "none";
      console.log(`Accounts: ${accountLine} · stored items: ${items!.n} · alerts sent: ${sent!.n} · waiting to send: ${pending!.n}\n\nLast runs:`);
      for (const r of runs) console.log(`  ${r.startedAt.toISOString()}  ${r.status.padEnd(8)} ${r.errorCode ?? ""} ${JSON.stringify(r.stats ?? {})}`);
      if (runs.length === 0) console.log("  (none yet)");
    }
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error(`✗ ${(err as Error).message}`);
  process.exit(1);
});
