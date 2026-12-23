import { getDeps } from "../../../server/deps";
import { saveSurveys, surveys } from "../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => surveys(req, getDeps(), {});
export const PUT = (req: Request) => saveSurveys(req, getDeps(), {});
