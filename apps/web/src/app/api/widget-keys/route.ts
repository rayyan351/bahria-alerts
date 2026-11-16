import { getDeps } from "../../../server/deps";
import { createWidget } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => createWidget(req, getDeps(), {});
