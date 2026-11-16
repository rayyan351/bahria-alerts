import { getDeps } from "../../../server/deps";
import { signIn, signOut } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A real CMS sign-in (a few requests, 1.2 s apart) can take several seconds.
export const maxDuration = 30;

export const POST = (req: Request) => signIn(req, getDeps(), {});
export const DELETE = (req: Request) => signOut(req, getDeps(), {});
