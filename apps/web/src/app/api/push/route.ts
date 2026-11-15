import { getDeps } from "../../../server/deps";
import { subscribe, unsubscribe } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => subscribe(req, getDeps(), {});
export const DELETE = (req: Request) => unsubscribe(req, getDeps(), {});
