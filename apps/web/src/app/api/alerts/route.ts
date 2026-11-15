import { getDeps } from "../../../server/deps";
import { alerts } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => alerts(req, getDeps(), {});
