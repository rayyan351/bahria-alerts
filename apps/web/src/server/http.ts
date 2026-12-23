import type { z } from "zod";

/** An error with a status and a stable code the UI can branch on. The message is safe to show. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const NO_STORE = { "cache-control": "no-store" };

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  const h = new Headers(headers);
  for (const [k, v] of Object.entries(NO_STORE)) h.set(k, v);
  h.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { status, headers: h });
}

export function errorResponse(err: HttpError): Response {
  return json({ error: { code: err.code, message: err.message } }, err.status, err.headers);
}

const MAX_BODY_BYTES = 8 * 1024;

/** Reads a small JSON body and validates it. Anything else is a 400 or 415, never a crash. */
export async function readJson<S extends z.ZodType>(req: Request, schema: S, opts: { maxBytes?: number } = {}): Promise<z.infer<S>> {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "BAD_CONTENT_TYPE", "Send JSON.");
  }
  const text = await req.text();
  if (text.length > (opts.maxBytes ?? MAX_BODY_BYTES)) throw new HttpError(413, "TOO_LARGE", "That request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "BAD_JSON", "That request isn't valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "INVALID_INPUT", parsed.error.issues[0]?.message ?? "Some fields are missing or wrong.");
  return parsed.data;
}

/**
 * Cross-site request protection for writes. Session cookies are SameSite=Lax already; this also
 * refuses any write whose Origin isn't the app itself (browsers always send Origin on fetch POSTs).
 */
export function assertSameOrigin(req: Request, appOrigin: string | undefined): void {
  const origin = req.headers.get("origin");
  const expected = appOrigin ?? new URL(req.url).origin;
  if (!origin || origin !== expected) throw new HttpError(403, "BAD_ORIGIN", "This request didn't come from Bahria Alerts.");
}

/** The caller's IP as Vercel reports it. Only used, hashed, for rate limiting. */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}
