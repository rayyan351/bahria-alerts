import { getDeps } from "../../../server/deps";
import { today } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => today(req, getDeps(), {});
