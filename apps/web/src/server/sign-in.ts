import { ENROLLMENT_PATTERN, normaliseEnrollment } from "@bahria-alerts/core";
import { schema } from "@bahria-alerts/db";
import { isPortalError } from "@bahria-alerts/portal-client";
import { seal } from "@bahria-alerts/vault";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { WebDeps } from "./deps.js";
import { HttpError } from "./http.js";
import { takeSignInAttempt } from "./rate-limit.js";

const { portalAccounts, users } = schema;

export const signInInput = z.object({
  enrollment: z.string().trim().min(1, "Enter your enrollment number.").max(20),
  password: z.string().min(1, "Enter your CMS password.").max(128),
  campusId: z.enum(["1", "2", "3", "9"]).default("2"),
});
export type SignInInput = z.infer<typeof signInInput>;

/**
 * Signs a student in with their CMS account: one real, read-only CMS sign-in to check the password,
 * then the password is sealed (we can't read it back here) and stored for the checker.
 * Signing in again later is how a student updates a changed password and resumes a paused account.
 */
export async function signInWithCms(deps: WebDeps, input: SignInInput, ip: string): Promise<{ userId: string; isNew: boolean }> {
  const enrollment = normaliseEnrollment(input.enrollment);
  if (!ENROLLMENT_PATTERN.test(enrollment)) throw new HttpError(400, "BAD_ENROLLMENT", "Enrollment numbers look like 02-134241-055.");

  await takeSignInAttempt(deps, enrollment, ip);

  let surveyLocked = false;
  try {
    await deps.createPortal().signIn({ enrollment, password: input.password, campusId: input.campusId });
  } catch (err) {
    if (isPortalError(err, "LOGIN_FAILED")) throw new HttpError(401, "WRONG_PASSWORD", "The CMS didn't accept that enrollment number and password.");
    // The CMS accepted the password but sent us to the teacher surveys: the account is real.
    if (isPortalError(err, "SURVEY_LOCK")) surveyLocked = true;
    else if (isPortalError(err, "LAYOUT_CHANGED")) {
      deps.log.error("CMS sign-in page changed", { code: err.code });
      throw new HttpError(502, "PORTAL_CHANGED", "The CMS sign-in page changed. We've been told and are fixing it.");
    } else if (isPortalError(err)) {
      throw new HttpError(503, "PORTAL_DOWN", "The CMS isn't responding right now. Please try again in a few minutes.");
    } else throw err;
  }

  const sealedPassword = seal(deps.vaultPublicKey, input.password, enrollment);
  const now = deps.now();
  const account = {
    sealedPassword, campusId: input.campusId, status: "active", loginFailures: 0, lastErrorCode: null,
    // Checked right away by the next run, so their courses and alerts show up within 30 minutes.
    nextCheckAt: now, updatedAt: now, ...(surveyLocked ? { surveyLockedAt: now } : {}),
  };

  return deps.db.transaction(async (tx) => {
    const [existing] = await tx.select({ userId: portalAccounts.userId }).from(portalAccounts).where(eq(portalAccounts.enrollment, enrollment));
    if (existing) {
      await tx.update(portalAccounts).set(account).where(eq(portalAccounts.userId, existing.userId));
      await tx.update(users).set({ active: true }).where(eq(users.id, existing.userId));
      return { userId: existing.userId, isNew: false };
    }
    const [user] = await tx.insert(users).values({ createdAt: now }).returning({ id: users.id });
    await tx.insert(portalAccounts).values({ userId: user!.id, enrollment, createdAt: now, ...account });
    return { userId: user!.id, isNew: true };
  });
}
