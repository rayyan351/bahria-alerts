/* Browser-side calls to our own API. Errors arrive as { error: { code, message } } with safe messages. */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? "GET",
      headers: init.body !== undefined ? { "content-type": "application/json" } : {},
      body: init.body !== undefined ? JSON.stringify(init.body) : null,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "OFFLINE", "You seem to be offline. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  if (!res.ok) {
    const retry = Number(res.headers.get("retry-after"));
    throw new ApiError(res.status, data?.error?.code ?? "UNEXPECTED", data?.error?.message ?? "Something went wrong. Please try again.", Number.isFinite(retry) && retry > 0 ? retry : null);
  }
  return data as T;
}
