import { CookieJar } from "tough-cookie";
import { fetch, type Dispatcher } from "undici";
import { DEFAULT_OPTIONS, type PortalClientOptions } from "../config.js";
import { PortalError } from "../errors.js";

export interface PageResponse {
  /** URL of the final page after all redirects. */
  url: string;
  status: number;
  body: string;
  /** Every URL visited, in order, including the first one. Tokens are NOT redacted here; use redactUrl() before logging. */
  chain: string[];
}

const MAX_REDIRECTS = 8;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Hide query-string values that may be tokens (e.g. the LMS sign-on `C=` parameter) before logging. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) u.searchParams.set(key, "REDACTED");
    return u.toString();
  } catch {
    return "[invalid url]";
  }
}

/**
 * A polite, cookie-keeping HTTP session for the portals.
 * - Follows redirects manually so cookies set on every hop are kept (needed for the CMS -> LMS sign-on).
 * - Waits `minDelayMs` between requests.
 * - Retries GETs on network errors and 5xx. POSTs are never retried, so a login is never sent twice.
 */
export class PortalSession {
  readonly jar = new CookieJar();
  private readonly opts: Required<PortalClientOptions>;
  private readonly dispatcher: Dispatcher | undefined;
  private lastRequestAt = 0;

  constructor(options: PortalClientOptions = {}, dispatcher?: Dispatcher) {
    this.opts = { ...DEFAULT_OPTIONS, ...options };
    this.dispatcher = dispatcher;
  }

  get(url: string): Promise<PageResponse> {
    return this.withRetries(() => this.request("GET", url));
  }

  /** POST an application/x-www-form-urlencoded form. Not retried. */
  postForm(url: string, fields: Record<string, string>, referer?: string): Promise<PageResponse> {
    const body = new URLSearchParams(fields).toString();
    return this.request("POST", url, body, referer);
  }

  private async withRetries(fn: () => Promise<PageResponse>): Promise<PageResponse> {
    let attempt = 0;
    for (;;) {
      try {
        return await fn();
      } catch (err) {
        const retryable = err instanceof PortalError && err.code === "PORTAL_UNAVAILABLE";
        if (!retryable || attempt >= this.opts.retries) throw err;
        await sleep(this.opts.retryBaseDelayMs * 2 ** attempt); // 2s, 4s, ...
        attempt += 1;
      }
    }
  }

  private async throttle(): Promise<void> {
    const wait = this.lastRequestAt + this.opts.minDelayMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastRequestAt = Date.now();
  }

  private async request(method: "GET" | "POST", startUrl: string, body?: string, referer?: string): Promise<PageResponse> {
    const chain: string[] = [];
    let url = startUrl;
    let currentMethod = method;
    let currentBody = body;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      chain.push(url);
      await this.throttle();

      const headers: Record<string, string> = {
        "user-agent": this.opts.userAgent,
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "en-US,en;q=0.9",
      };
      const cookie = await this.jar.getCookieString(url);
      if (cookie) headers.cookie = cookie;
      if (currentMethod === "POST") headers["content-type"] = "application/x-www-form-urlencoded";
      if (referer) headers.referer = referer;

      let res;
      try {
        res = await fetch(url, {
          method: currentMethod,
          headers,
          ...(currentMethod === "POST" && currentBody !== undefined ? { body: currentBody } : {}),
          redirect: "manual",
          signal: AbortSignal.timeout(this.opts.timeoutMs),
          ...(this.dispatcher ? { dispatcher: this.dispatcher } : {}),
        });
      } catch (err) {
        throw new PortalError("PORTAL_UNAVAILABLE", `Request failed: ${(err as Error).name}`, { url: redactUrl(url) }, { cause: err });
      }

      for (const setCookie of res.headers.getSetCookie()) {
        await this.jar.setCookie(setCookie, url, { ignoreError: true });
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel();
        if (!location) throw new PortalError("PORTAL_UNAVAILABLE", "Redirect without Location header", { url: redactUrl(url) });
        referer = url;
        url = new URL(location, url).toString();
        // 301/302/303 after a POST become a GET, as browsers do.
        if (res.status !== 307 && res.status !== 308) {
          currentMethod = "GET";
          currentBody = undefined;
        }
        continue;
      }

      const text = await res.text();
      if (res.status >= 500) {
        throw new PortalError("PORTAL_UNAVAILABLE", `Portal returned ${res.status}`, { url: redactUrl(url), status: res.status });
      }
      return { url, status: res.status, body: text, chain };
    }

    throw new PortalError("TOO_MANY_REDIRECTS", "Too many redirects", { chain: chain.map(redactUrl) });
  }
}
