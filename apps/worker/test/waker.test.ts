import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FcmWaker, parseServiceAccount } from "../src/notifier/waker.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const sa = { project_id: "bahria-alerts-test", client_email: "fcm@bahria-alerts-test.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };

/** A fake Google: the token endpoint and FCM, with scripted answers per device token. */
function fakeGoogle(answers: Record<string, number[]> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  let tokensIssued = 0;
  const http = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      tokensIssued += 1;
      return Response.json({ access_token: `access-${tokensIssued}`, expires_in: 3600 });
    }
    const token = (JSON.parse(String(init.body)) as { message: { token: string } }).message.token;
    const status = answers[token]?.shift() ?? 200;
    return new Response(status === 400 ? '{"error":{"status":"INVALID_ARGUMENT","details":[{"errorCode":"UNREGISTERED"}]}}' : "{}", { status });
  }) as unknown as typeof fetch;
  return { http, calls, issued: () => tokensIssued };
}

describe("waking widgets through Firebase", () => {
  it("signs in with a JWT signed by the service account, and sends a silent high-priority refresh", async () => {
    const g = fakeGoogle();
    const r = await new FcmWaker(sa, g.http).wake(["device-1"]);
    expect(r).toEqual({ sent: 1, gone: [], failed: 0 });

    const assertion = new URLSearchParams(String(g.calls[0]!.init.body)).get("assertion")!;
    const [h, c, sig] = assertion.split(".");
    expect(createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, sig!, "base64url")).toBe(true);
    expect(JSON.parse(Buffer.from(c!, "base64url").toString())).toMatchObject({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging" });

    const send = g.calls[1]!;
    expect(send.url).toBe("https://fcm.googleapis.com/v1/projects/bahria-alerts-test/messages:send");
    expect((send.init.headers as Record<string, string>).authorization).toBe("Bearer access-1");
    // Only "refresh": no student data goes through Google.
    expect(JSON.parse(String(send.init.body))).toEqual({ message: { token: "device-1", data: { t: "refresh" }, android: { priority: "high", ttl: "900s", collapse_key: "today" } } });
  });

  it("reuses its sign-in, signs in again when FCM refuses it, and reports uninstalled apps", async () => {
    const g = fakeGoogle({ "device-2": [401, 200], "gone-1": [404], "gone-2": [400], "busy": [503] });
    const waker = new FcmWaker(sa, g.http);
    expect(await waker.wake(["device-1"])).toEqual({ sent: 1, gone: [], failed: 0 });
    expect(await waker.wake(["device-2", "gone-1", "gone-2", "busy"])).toEqual({ sent: 1, gone: ["gone-1", "gone-2"], failed: 1 });
    expect(g.issued()).toBe(2); // once at first, once after the 401
    expect(await waker.wake([])).toEqual({ sent: 0, gone: [], failed: 0 });
  });

  it("reads the service account as JSON or base64, and refuses an incomplete one", () => {
    const json = JSON.stringify({ ...sa, type: "service_account" });
    expect(parseServiceAccount(json)).toEqual(sa);
    expect(parseServiceAccount(Buffer.from(json).toString("base64"))).toEqual(sa);
    expect(() => parseServiceAccount(JSON.stringify({ project_id: "x" }))).toThrow(/missing/);
  });
});
