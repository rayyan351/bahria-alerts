import { getDeps } from "../../../../server/deps";
import { course, updateCourse } from "../../../../server/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = async (req: Request, ctx: { params: Promise<{ courseId: string }> }) => updateCourse(req, getDeps(), await ctx.params);
export const GET = async (req: Request, ctx: { params: Promise<{ courseId: string }> }) => course(req, getDeps(), await ctx.params);
