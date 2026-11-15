import { getDeps } from "../../../server/deps";
import { config } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => config(req, getDeps(), {});
