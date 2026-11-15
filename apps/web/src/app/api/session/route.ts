import { getDeps } from "../../../server/deps";
import { signIn, signOut } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => signIn(req, getDeps(), {});
export const DELETE = (req: Request) => signOut(req, getDeps(), {});
