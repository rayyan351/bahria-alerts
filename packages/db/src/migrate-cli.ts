import { config } from "dotenv";
for (const file of [".env", "../../.env.local", "../../.env"]) config({ path: file, quiet: true });
import { connect } from "./client.js";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}
const handle = connect(url, { migrationUrl: process.env.DATABASE_URL_UNPOOLED });
await handle.migrate();
await handle.close();
console.log("✓ Database is up to date");
