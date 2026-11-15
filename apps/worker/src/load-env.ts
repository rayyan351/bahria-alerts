import { config } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * Loads settings from, in order of priority:
 *   1. real environment variables (a host's secrets)
 *   2. apps/worker/.env        (your CMS login, OWNER_EMAIL, RESEND_API_KEY)
 *   3. <repo root>/.env.local  (written by `neon deploy` / `neon env pull`)
 *   4. <repo root>/.env
 * dotenv never overrides a variable that is already set, so earlier sources win.
 */
const workerDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const rootDir = path.join(workerDir, "..", "..");
for (const file of [path.join(workerDir, ".env"), path.join(rootDir, ".env.local"), path.join(rootDir, ".env")]) {
  config({ path: file, quiet: true });
}
