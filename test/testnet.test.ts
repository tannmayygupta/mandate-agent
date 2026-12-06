// The public /testnet page shows recorded Celo Sepolia evidence. It must show only what the committed files hold, label the mock venue
// and the mainnet limits, escape everything, and say "none recorded" when a file is missing. No network.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDataDir } from "./tempDir.js";

process.env.DATA_DIR = tempDataDir("mandate-testnet-page-");
const { loadTestnetEvidence, testnetHtml } = await import("../src/web/testnet.js");
const { createApp } = await import("../src/app.js");

const repo = fileURLToPath(new URL("../", import.meta.url));
const filesText = () => [join(repo, "deployments", "celo-sepolia.json"), ...readdirSync(join(repo, "evidence")).map((f) => join(repo, "evidence", f))].map((p) => readFileSync(p, "utf8")).join("\n").toLowerCase();

describe("/testnet: recorded Celo Sepolia evidence", () => {
  const real = loadTestnetEvidence(repo);
  const html = testnetHtml(real);

  test("the committed record loads: run, deployment, identity, verifier snapshot, six refusals, setup/grant/revoke, a refusal after the revoke", () => {
    assert.ok(real.run && real.deployment && real.identity && real.verify);
    assert.equal(real.run!.chainId, 11142220);
    assert.ok(real.verify!.runs.length >= 1 && real.verify!.runs.every((r) => r.ok), "the recorded verifier verdict is a pass");
    assert.equal(real.refusals.length, 6, real.refusals.map((r) => r.attempt).join(" | "));
    assert.ok(real.milestones.every((m) => m.ok && m.hash), JSON.stringify(real.milestones));
    assert.ok(real.revokedRefusal && /unknown/i.test(real.revokedRefusal.reason));
  });

  test("every transaction and address the page links to is in the committed evidence files (nothing is typed into the page)", () => {
    const text = filesText();
    const hashes = [...html.matchAll(/\/tx\/(0x[0-9a-fA-F]{64})/g)].map((m) => m[1].toLowerCase());
    const addrs = [...html.matchAll(/\/address\/(0x[0-9a-fA-F]{40})/g)].map((m) => m[1].toLowerCase());
    assert.ok(hashes.length >= 15 && addrs.length >= 5, `${hashes.length} tx links, ${addrs.length} address links`);
    for (const h of hashes) assert.ok(text.includes(h), `tx ${h} is not in the evidence files`);
    for (const a of addrs) assert.ok(text.includes(a), `address ${a} is not in the evidence files`);
    assert.ok(hashes.every((h) => html.includes(`https://celo-sepolia.blockscout.com/tx/`)), "links point at the Sepolia explorer");
  });

  test("it says what it is: testnet, mock venue, no Textile swap, nothing on mainnet, BRL unpaid, x402 not settled", () => {
    assert.match(html, /testnet, not mainnet/);
    assert.match(html, /MockTextile/);
    assert.match(html, /No Textile swap is claimed/);
    assert.match(html, /Nothing has run on Celo mainnet/);
    assert.match(html, /BRL was not paid/);
    assert.match(html, /blocked by an external dependency/);
    assert.ok(!/mainnet verified|live on mainnet/i.test(html));
  });

  test("the route serves it in any mode, and /api/testnet returns the same record", async () => {
    const app = createApp({ mode: "sim", network: "simulation", portFor: () => { throw new Error("not used"); } } as never);
    const r = await app.request("/testnet");
    assert.equal(r.status, 200);
    assert.match(await r.text(), /Testnet <span class="mark">evidence/);
    const j = (await (await app.request("/api/testnet")).json()) as { run: { runId: string } };
    assert.equal(j.run.runId, real.run!.runId);
  });
});

describe("/testnet: missing and hostile input", () => {
  test("an empty directory renders honest empty states, no links and no throw", () => {
    const d = tempDataDir("mandate-testnet-empty-");
    const e = loadTestnetEvidence(d);
    assert.deepEqual([e.run, e.deployment, e.identity, e.verify, e.refusals.length, e.revokedRefusal], [null, null, null, null, 0, null]);
    const html = testnetHtml(e);
    assert.match(html, /none recorded/);
    assert.match(html, /No verifier snapshot is recorded/);
    assert.ok(!/blockscout\.com\/tx\//.test(html), "no transaction link without evidence");
  });

  test("a refusal reason carrying markup is escaped", () => {
    const d = tempDataDir("mandate-testnet-hostile-");
    mkdirSync(join(d, "evidence"));
    writeFileSync(join(d, "evidence", "sepolia-e2e-x.json"), JSON.stringify({ steps: [{ name: "session key tries <b>x</b>", ok: true, detail: { refusedBy: "PayoutRouter<script>alert(1)</script>", reason: "NotPayee <img src=x onerror=alert(1)>" } }] }));
    const html = testnetHtml(loadTestnetEvidence(d));
    assert.ok(!html.includes("<script>alert(1)</script>") && !html.includes("<img src=x"));
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  });

  test("a hash-shaped field that is not a 32-byte hash is never turned into an explorer link", () => {
    const d = tempDataDir("mandate-testnet-badhash-");
    mkdirSync(join(d, "evidence"));
    writeFileSync(join(d, "evidence", "sepolia-e2e-x.json"), JSON.stringify({ steps: [{ name: "owner setup (admin-signed)", ok: true, detail: { tx: "0x1234\"><a href=//evil>" } }] }));
    const e = loadTestnetEvidence(d);
    assert.equal(e.milestones[0].hash, null);
    assert.ok(!/evil/.test(testnetHtml(e)));
  });
});
