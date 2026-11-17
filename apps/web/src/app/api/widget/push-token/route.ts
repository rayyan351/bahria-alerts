import { getDeps } from "../../../../server/deps";
import { widgetPushToken } from "../../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PUT = (req: Request) => widgetPushToken(req, getDeps(), {});
