import { cookies } from "next/headers";
import { cache } from "react";
import { getDeps } from "./deps";
import { readSessionByToken, SESSION_COOKIE, type Session } from "./session";

/**
 * The signed-in user for a server-rendered page, or null. Never throws: a page still renders if the DB is down.
 * Cached per request, so the layout and the page share one lookup.
 */
export const pageSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    return await readSessionByToken(getDeps(), token);
  } catch {
    return null;
  }
});
