import "./load-env.js";
import { connect, schema } from "@bahria-alerts/db";
import { BahriaPortalClient } from "@bahria-alerts/portal-client";
import { count, desc, eq } from "drizzle-orm";
import { runCycle, STATE, type CycleDeps } from "./cycle.js";
import { loadEnv } from "./env.js";
import { consoleLogger as log } from "./logger.js";
import { ConsoleMailer, ResendMailer } from "./notifier/mailer.js";
import { nextDelayMs } from "./schedule.js";
import { ensureOwner, setState } from "./store.js";

const USAGE = `Usage: pnpm <command>   (inside apps/worker)

  start        Check now, then keep checking on a schedule (every 30 min by day, 2 h overnight)
  once         Run a single check and exit
  status       Show the last runs and what is stored
  resume       Clear the pause that follows repeated sign-in failures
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
  const owner = await ensureOwner(db, env.OWNER_EMAIL, env.OWNER_NAME);
  const mailer = env.RESEND_API_KEY ? new ResendMailer(env.RESEND_API_KEY, env.EMAIL_FROM) : new ConsoleMailer();

  const deps: CycleDeps = {
    db,
    createPortal: () => new BahriaPortalClient(),
    credentials: { enrollment: env.BAHRIA_ENROLLMENT, password: env.BAHRIA_PASSWORD, campusId: env.BAHRIA_CAMPUS_ID },
    owner,
    mailer,
    log,
    now: () => new Date(),
    attendanceWarnBelow: env.ATTENDANCE_WARN_BELOW,
  };

  try {
    if (command === "once") {
      const result = await runCycle(deps);
      process.exitCode = result.status === "failed" ? 1 : 0;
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
        await runCycle(deps);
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
      await setState(db, STATE.paused, false, new Date());
      await setState(db, STATE.loginFailures, 0, new Date());
      console.log("✓ Checks resumed. The next run will try to sign in again.");
    } else if (command === "test-email") {
      await mailer.send({ to: owner.email, subject: "✅ Bahria Alerts test email", text: "If you can read this, email delivery works.", html: "<p>If you can read this, email delivery works.</p>" });
      console.log(`✓ Test email handed to ${env.RESEND_API_KEY ? "Resend" : "the console (no RESEND_API_KEY set)"} for ${owner.email}`);
    } else {
      const runs = await db.select().from(schema.checkRuns).orderBy(desc(schema.checkRuns.startedAt)).limit(5);
      const [items] = await db.select({ n: count() }).from(schema.items);
      const [pending] = await db.select({ n: count() }).from(schema.deliveries).where(eq(schema.deliveries.status, "pending"));
      const [sent] = await db.select({ n: count() }).from(schema.deliveries).where(eq(schema.deliveries.status, "sent"));
      console.log(`Stored items: ${items!.n} · alerts sent: ${sent!.n} · waiting to send: ${pending!.n}\n\nLast runs:`);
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
