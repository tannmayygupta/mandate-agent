import { test } from "node:test";
import assert from "node:assert/strict";

delete process.env.SIM;
const { checkBeforePay } = await import("../src/kit/vet402.js");

const realFetch = globalThis.fetch;
function stub(rec: string | null, seen: string[]) {
  globalThis.fetch = (async (u: string, init?: RequestInit) => {
    seen.push(`${u} ${(init?.headers as Record<string, string> | undefined)?.authorization ? "auth" : "noauth"}`);
    if (String(u).includes("/resolve")) return new Response(JSON.stringify(rec === null ? {} : { resource: { resource_id: "r1" } }));
    return new Response(JSON.stringify({ recommendation: rec }));
  }) as typeof fetch;
}

test("vet402 check is off without a key", async () => {
  delete process.env.VET402_API_KEY;
  const seen: string[] = []; stub("BLOCK", seen);
  assert.deepEqual(await checkBeforePay("https://g.example/a"), { checked: false });
  assert.equal(seen.length, 0);
  globalThis.fetch = realFetch;
});

test("vet402 check resolves keyless and sends the key only to the decision", async () => {
  process.env.VET402_API_KEY = "k";
  const seen: string[] = []; stub("BLOCK", seen);
  const r = await checkBeforePay("https://g.example/b");
  assert.deepEqual(r, { checked: true, recommendation: "BLOCK", resourceId: "r1" });
  assert.match(seen[0], /\/resolve\?method=POST&q=https%3A%2F%2Fg\.example%2Fb noauth$/);
  assert.match(seen[1], /\/resources\/r1\/decision\?role=payer auth$/);
  globalThis.fetch = realFetch; delete process.env.VET402_API_KEY;
});

test("vet402 check does not block when the url is unknown or vet402 is down", async () => {
  process.env.VET402_API_KEY = "k";
  stub(null, []);
  assert.equal((await checkBeforePay("https://g.example/c")).checked, false);
  globalThis.fetch = (async () => { throw new Error("down"); }) as typeof fetch;
  const r = await checkBeforePay("https://g.example/d");
  assert.equal(r.checked, false);
  globalThis.fetch = realFetch; delete process.env.VET402_API_KEY;
});
