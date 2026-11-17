import { createSign } from "node:crypto";

/*
 * Wakes the Android widget the moment the checker finds an attendance mark, through Firebase Cloud
 * Messaging: a tiny, silent, high-priority "refresh" message. The app then fetches its card itself,
 * so no student data travels through Google. HTTP v1 API with a service account; no Firebase SDK.
 */

export interface WakeResult {
  sent: number;
  /** Tokens FCM says no longer exist (app uninstalled, data cleared): forget them. */
  gone: string[];
  failed: number;
}

export interface WidgetWaker {
  wake(tokens: string[]): Promise<WakeResult>;
}

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

/** FCM_SERVICE_ACCOUNT holds the service account JSON, as is or base64-encoded (one line in .env). */
export function parseServiceAccount(raw: string): ServiceAccount {
  const text = raw.trim().startsWith("{") ? raw : Buffer.from(raw.trim(), "base64").toString("utf8");
  const sa = JSON.parse(text) as Partial<ServiceAccount>;
  if (!sa.project_id || !sa.client_email || !sa.private_key) throw new Error("FCM_SERVICE_ACCOUNT is missing project_id, client_email or private_key");
  return { project_id: sa.project_id, client_email: sa.client_email, private_key: sa.private_key };
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const b64url = (s: string) => Buffer.from(s).toString("base64url");

export class FcmWaker implements WidgetWaker {
  private access: { token: string; until: number } | null = null;

  constructor(
    private readonly sa: ServiceAccount,
    private readonly http: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  /** An OAuth token for FCM, from a JWT signed with the service account key. Reused until near expiry. */
  private async accessToken(force = false): Promise<string> {
    const t = this.now();
    if (!force && this.access && this.access.until > t + 60_000) return this.access.token;
    const iat = Math.floor(t / 1000);
    const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iss: this.sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }))}`;
    const jwt = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(this.sa.private_key, "base64url")}`;
    const res = await this.http(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`FCM sign-in failed (${res.status})`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error("FCM sign-in returned no token");
    this.access = { token: body.access_token, until: t + (body.expires_in ?? 3600) * 1000 };
    return body.access_token;
  }

  private send(token: string, access: string) {
    return this.http(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.sa.project_id)}/messages:send`, {
      method: "POST",
      headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
      body: JSON.stringify({
        message: {
          token,
          data: { t: "refresh" },
          // High priority so a dozing phone wakes; one pending refresh per phone is enough.
          android: { priority: "high", ttl: "900s", collapse_key: "today" },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
  }

  async wake(tokens: string[]): Promise<WakeResult> {
    const out: WakeResult = { sent: 0, gone: [], failed: 0 };
    if (tokens.length === 0) return out;
    let access = await this.accessToken();
    for (const token of tokens) {
      try {
        let res = await this.send(token, access);
        if (res.status === 401) {
          access = await this.accessToken(true);
          res = await this.send(token, access);
        }
        if (res.ok) out.sent += 1;
        else if (res.status === 404 || (res.status === 400 && /UNREGISTERED|registration token/i.test(await res.text()))) out.gone.push(token);
        else out.failed += 1;
      } catch {
        out.failed += 1;
      }
    }
    return out;
  }
}
