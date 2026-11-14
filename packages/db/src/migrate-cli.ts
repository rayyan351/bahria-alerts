import "dotenv/config";
import { connect } from "./client.js";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}
const handle = connect(url);
await handle.migrate();
await handle.close();
console.log("✓ Database is up to date");
