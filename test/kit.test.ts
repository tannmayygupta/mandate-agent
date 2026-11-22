// Sanity tests for the infrastructure kit and the Stablecoin Corridors configuration (simulated chain, no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey } from "viem/accounts";
import { concat, getAddress, isAddress, parseUnits } from "viem";

process.env.SIM = "1";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-test-"));
process.env.AGENT_PRIVATE_KEY = generatePrivateKey();
process.env.ATTRIBUTION_CODE = "celo_test00000001";

const cfg = await import("../src/kit/config.js");
const { sim } = await import("../src/kit/sim.js");
const textile = await import("../src/kit/textile.js");
const { AGENT, balanceOf, sendTransfer } = await import("../src/kit/chain.js");

test("corridor token configuration: checksummed addresses and per-token decimals", () => {
  for (const l of Object.values(cfg.LOCALS)) {
    assert.ok(isAddress(l.address), l.symbol);
    assert.equal(getAddress(l.address), l.address, `${l.symbol} must be checksummed`);
  }
  assert.equal(cfg.LOCALS.NGN.decimals, 6);
  assert.equal(cfg.LOCALS.IDR.decimals, 2);
  assert.equal(cfg.LOCALS.BRL.decimals, 18);
  assert.deepEqual(cfg.ACTIVE_CURRENCIES, ["NGN", "IDR", "BRL", "ARS", "COP"]);
});

test("simulated Textile quotes handle 6-, 2- and 18-decimal corridors", async () => {
  const ngn = await textile.localPerUsd("NGN");
  const idr = await textile.localPerUsd("IDR");
  const brl = await textile.localPerUsd("BRL");
  assert.ok(ngn.ok && Math.abs(ngn.rate - 1500 * 0.9993) < 1, `NGN rate ${ngn.rate}`);
  assert.ok(idr.ok && Math.abs(idr.rate - 16000 * 0.9993) < 10, `IDR rate ${idr.rate}`);
  assert.ok(brl.ok && Math.abs(brl.rate - 5.6 * 0.9993) < 0.01, `BRL rate ${brl.rate}`);
});

test("simulated swap into cNGN credits the right amount and enforces the venue minimum", async () => {
  sim.reset();
  sim.credit(cfg.STABLES.USDT.address, AGENT, parseUnits("10", 6));
  await assert.rejects(textile.swap(cfg.STABLES.USDT.address, cfg.LOCALS.NGN.address, parseUnits("0.5", 6)), /minimum/);
  const r = await textile.swap(cfg.STABLES.USDT.address, cfg.LOCALS.NGN.address, parseUnits("2", 6));
  assert.equal(await balanceOf(cfg.LOCALS.NGN.address), r.bought);
  assert.ok(Number(r.bought) / 1e6 > 2 * 1500 * 0.99, "about 3000 cNGN for $2");
});

test("transfers move simulated balances and are logged for onchain matching", async () => {
  sim.reset();
  sim.credit(cfg.LOCALS.IDR.address, AGENT, 1_000_000n);
  const to = getAddress("0x2222222222222222222222222222222222222222");
  await sendTransfer(cfg.LOCALS.IDR.address, to, 250_000n);
  assert.equal(await balanceOf(cfg.LOCALS.IDR.address), 750_000n);
  assert.equal(sim.get(cfg.LOCALS.IDR.address, to), 250_000n);
  assert.equal(sim.logs.length, 1);
});

test("attribution suffix round-trips", async () => {
  const { toDataSuffix, fromDataSuffix } = await import("@celo/attribution-tags");
  const decoded = fromDataSuffix(concat(["0xa9059cbb", toDataSuffix(cfg.ENV.attribution)]));
  assert.deepEqual(decoded?.codes, ["celo_test00000001"]);
});
