import { getDeps } from "../../../server/deps";
import { attendance } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => attendance(req, getDeps(), {});
