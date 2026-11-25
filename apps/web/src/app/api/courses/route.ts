import { getDeps } from "../../../server/deps";
import { listCourses } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => listCourses(req, getDeps(), {});
