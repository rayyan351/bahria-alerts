import { getDeps } from "../../../server/deps";
import { deleteMe, me } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => me(req, getDeps(), {});
export const DELETE = (req: Request) => deleteMe(req, getDeps(), {});
