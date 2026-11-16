import { schema } from "@bahria-alerts/db";
import { and, eq, gt } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import type { WebDeps } from "./deps.js";
import { HttpError } from "./http.js";

const { sessions } = schema;

/** __Host- cookies must be Secure, have Path=/ and no Domain: they can't be set or read by subdomains. */
export const SESSION_COOKIE = "__Host-ba_session";
const DAY = 24 * 60 * 60 * 1000;
/** Students stay signed in for 90 days of inactivity. Each visit a day or more apart extends it. */
export const SESSION_TTL_MS = 90 * DAY;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

function cookie(value: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export const clearSessionCookie = () => cookie("", 0);

export function readSessionToken(req: Request): string | null {
  const header = req.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) {
      const value = rest.join("=");
      return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
    }
  }
  return null;
}

/** Starts a session and returns the Set-Cookie header for it. */
export async function createSession(deps: WebDeps, userId: string, userAgent: string | null): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const now = deps.now();
  await deps.db.insert(sessions).values({
    tokenHash: hash(token), userId, createdAt: now, lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    userAgent: userAgent?.slice(0, 200) ?? null,
  });
  return cookie(token, SESSION_TTL_MS / 1000);
}

export interface Session {
  userId: string;
  tokenHash: string;
}

/** The signed-in user, or null. Expired sessions count as signed out. */
export async function readSession(deps: WebDeps, req: Request): Promise<Session | null> {
  const token = readSessionToken(req);
  return token ? readSessionByToken(deps, token) : null;
}

/** For server-rendered pages, which get the cookie from next/headers rather than a Request. */
export async function readSessionByToken(deps: WebDeps, token: string): Promise<Session | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const now = deps.now();
  const [row] = await deps.db.select().from(sessions).where(and(eq(sessions.tokenHash, hash(token)), gt(sessions.expiresAt, now)));
  if (!row) return null;
  if (now.getTime() - row.lastSeenAt.getTime() > DAY) {
    await deps.db.update(sessions).set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) }).where(eq(sessions.tokenHash, row.tokenHash));
  }
  return { userId: row.userId, tokenHash: row.tokenHash };
}

export async function requireSession(deps: WebDeps, req: Request): Promise<Session> {
  const s = await readSession(deps, req);
  if (!s) throw new HttpError(401, "SIGNED_OUT", "Please sign in.", { "set-cookie": clearSessionCookie() });
  return s;
}

export async function destroySession(deps: WebDeps, tokenHash: string): Promise<void> {
  await deps.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}
