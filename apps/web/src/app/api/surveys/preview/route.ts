import { getDeps } from "../../../../server/deps";
import { previewSurveyAnswers } from "../../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request) => previewSurveyAnswers(req, getDeps(), {});
