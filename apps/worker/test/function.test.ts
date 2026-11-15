import { createTestDb } from "@bahria-alerts/db/testing";
import { describe, expect, it } from "vitest";
import { handleRequest } from "../src/function.js";
import { acquireLease, releaseLease } from "../src/lease.js";

const delivery = (body: Record<string, unknown>, headerId?: string) =>
  new Request("https://checker.example/", {
    method: "POST",
    headers: { "content-type": "application/json", ...(headerId ? { "x-neon-trigger-invocation-id": headerId } : {}) },
    body: JSON.stringify(body),
  });

const schedule = (id: string) => ({
  version: 1,
  invocation_id: id,
  trigger: { type: "schedule", id: "trigger-1", name: "checks-day" },
  data: { scheduled_at: "2026-11-15T10:00:00Z" },
});

describe("Neon Function entry", () => {
  const ran: string[] = [];
  const fakeRun = async (name: string) => {
    ran.push(name);
    return Response.json({ status: "ok" });
  };

  it("runs a check for a genuine schedule delivery", async () => {
    const res = await handleRequest(delivery(schedule("inv-1"), "inv-1"), fakeRun);
    expect(res.status).toBe(200);
    expect(ran).toEqual(["checks-day"]);
  });

  it("refuses a POST without the trigger header (anyone can reach the URL)", async () => {
    expect((await handleRequest(delivery(schedule("inv-2")), fakeRun)).status).toBe(401);
  });

  it("refuses a header that doesn't match the body", async () => {
    expect((await handleRequest(delivery(schedule("inv-3"), "other"), fakeRun)).status).toBe(401);
  });

  it("refuses GET and malformed bodies", async () => {
    expect((await handleRequest(new Request("https://checker.example/"), fakeRun)).status).toBe(404);
    expect((await handleRequest(delivery({ hello: 1 }, "x"), fakeRun)).status).toBe(400);
    expect(ran).toEqual(["checks-day"]);
  });
});

describe("run lease", () => {
  it("lets only one check run at a time, and expires if never released", async () => {
    const { db, close } = await createTestDb();
    const t0 = new Date("2026-11-15T10:00:00Z");
    expect(await acquireLease(db, "a", t0, 60_000)).toBe(true);
    expect(await acquireLease(db, "b", new Date(t0.getTime() + 30_000), 60_000)).toBe(false);
    expect(await acquireLease(db, "b", new Date(t0.getTime() + 61_000), 60_000)).toBe(true); // a crashed; lease expired

    await releaseLease(db, "a"); // a stale holder can't release b's lease
    expect(await acquireLease(db, "c", new Date(t0.getTime() + 62_000), 60_000)).toBe(false);
    await releaseLease(db, "b");
    expect(await acquireLease(db, "c", new Date(t0.getTime() + 63_000), 60_000)).toBe(true);
    await close();
  });
});
