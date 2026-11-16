import { cookies } from "next/headers";
import { getDeps } from "./deps";
import { readSessionByToken, SESSION_COOKIE, type Session } from "./session";

/** The signed-in user for a server-rendered page, or null. Never throws: a page still renders if the DB is down. */
export async function pageSession(): Promise<Session | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    return await readSessionByToken(getDeps(), token);
  } catch {
    return null;
  }
}
