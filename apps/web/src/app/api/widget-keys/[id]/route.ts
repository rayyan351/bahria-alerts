import { getDeps } from "../../../../server/deps";
import { deleteWidget } from "../../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const DELETE = async (req: Request, ctx: { params: Promise<{ id: string }> }) => deleteWidget(req, getDeps(), await ctx.params);
