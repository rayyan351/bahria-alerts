import { getDeps } from "../../../server/deps";
import { exams } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => exams(req, getDeps(), {});
