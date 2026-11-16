import { getDeps } from "../../../../server/deps";
import { widgetDisconnect } from "../../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const DELETE = (req: Request) => widgetDisconnect(req, getDeps(), {});
