import { getDeps } from "../../../../server/deps";
import { widgetCard } from "../../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => widgetCard(req, getDeps(), {});
