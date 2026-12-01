// The Altana adapter and the session permissions, against a stub client (no relay, no network):
// least authority (the allowlist holds ONLY the three agent methods), the caps, the grant/revoke calls, and key hygiene
// (nothing secret is ever persisted). The real relay is exercised by scripts/sepolia-e2e.ts when testnet funds exist.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, type Address, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-altana-"));

const cfgMod = await import("../src/kit/config.js");
const { deriveConfig, sessionPermissions } = await import("../src/core/setup.js");
const { AGENT_SIGNATURES, OWNER_ONLY_SIGNATURES } = await import("../src/core/routerAbi.js");
const altana = await import("../src/live/altana.js");
type Mandate = import("../src/kit/store.js").Mandate;

const A = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const ROUTER = A(0x7007), DESK = A(0xde5c), USDT = cfgMod.STABLES.USDT.address;
const tokens = { usdt: USDT, local: { NGN: cfgMod.LOCALS.NGN.address, IDR: cfgMod.LOCALS.IDR.address } };
const mandate: Mandate = {
  id: "m1", createdAt: 0, ownerWallet: A(0xa001), label: "Acme", status: "active", dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: 1_900_000_000,
  payees: [{ id: "ada", label: "Ada", address: A(10), currency: "NGN", maxPerPayoutUsd: 300 }, { id: "budi", label: "Budi", address: A(12), currency: "IDR", maxPerPayoutUsd: 300 }],
};
const cfg = deriveConfig(mandate, DESK, tokens, { NGN: 1500, IDR: 16000 });
const fee = { token: USDT, limit: 5_000_000n };

describe("session permissions: least authority", () => {
  const p = sessionPermissions(ROUTER, cfg, AGENT_SIGNATURES, fee);

  test("the allowlist is the router and exactly the three agent methods, nothing else", () => {
    assert.deepEqual(p.calls.map((c) => c.signature).sort(), [...AGENT_SIGNATURES].sort());
    assert.ok(p.calls.every((c) => c.to === ROUTER), "every call permission is pinned to the router address");
    for (const owner of OWNER_ONLY_SIGNATURES) assert.ok(!p.calls.some((c) => c.signature === owner), `${owner} must never be grantable to the agent`);
    assert.equal(p.calls.length, 3);
  });

  test("spend caps: one daily cap per token the router can pull, and the relay fee is added to the same token's cap", () => {
    const byToken = new Map(p.spend.map((s) => [s.token?.toLowerCase(), s]));
    assert.equal(byToken.get(USDT.toLowerCase())!.limit, cfg.releaseLimit.dailyMax + fee.limit, "USDT cap = release cap + fee budget (the fee comes out of the same cap)");
    for (const l of cfg.payLimits) assert.equal(byToken.get(l.token.toLowerCase())!.limit, l.dailyMax);
    assert.ok(p.spend.every((s) => s.period === "day"));
    assert.equal(p.spend.length, 1 + cfg.payLimits.length);
  });

  test("a fee in the native token gets its own cap instead of widening a token cap", () => {
    const n = sessionPermissions(ROUTER, cfg, AGENT_SIGNATURES, { limit: 10n ** 17n });
    assert.equal(n.spend.length, 2 + cfg.payLimits.length);
    assert.ok(n.spend.some((s) => s.token === undefined && s.limit === 10n ** 17n));
    const usdt = n.spend.find((s) => s.token?.toLowerCase() === USDT.toLowerCase())!;
    assert.equal(usdt.limit, cfg.releaseLimit.dailyMax);
  });
});

describe("grant, revoke and persistence", () => {
  const sessionKey = generatePrivateKey();
  const signer = altana.signerFromPrivateKey(sessionKey);
  const ownerSigner = altana.signerFromPrivateKey(generatePrivateKey());
  const calls: { name: string; args: any }[] = [];
  const stub = (status: string, legs: any[] = []) => ({
    createWallet: async () => ({ address: A(0xa001) }),
    grantSession: async (a: any) => { calls.push({ name: "grantSession", args: a }); return { status, legs, transactionHash: "0x" + "ab".repeat(32) }; },
    revokeSession: async (a: any) => { calls.push({ name: "revokeSession", args: a }); return { transactionHash: "0x" + "cd".repeat(32) }; },
  });
  const kit = (client: any) => ({ client, net: { chainId: 42220 }, signer: ownerSigner, wallet: { address: A(0xa001) } }) as never;
  const perms = sessionPermissions(ROUTER, cfg, AGENT_SIGNATURES, fee);

  test("grant sends the owner's signer, the agent's PUBLIC signer, the permissions, the expiry and the fee token", async () => {
    calls.length = 0;
    const res = await altana.grantAgentSession(kit(stub("granted", [{ chainId: 42220, kind: "account", status: "CONFIRMED" }])), { permissions: perms, expiry: 1_900_000_000, sessionSigner: signer, feeToken: USDT });
    assert.equal(res.status, "granted");
    const a = calls[0].args;
    assert.equal(a.chainId, 42220);
    assert.equal(a.expiry, 1_900_000_000);
    assert.deepEqual(a.permissions, perms);
    assert.equal(a.feeToken, USDT);
    assert.equal(a.signer, ownerSigner, "the OWNER's admin signer authorises the grant");
    assert.equal(a.sessionSigner.address, signer.address);
  });

  test("a grant that is not 'granted' fails loudly with each leg's reason", async () => {
    const legs = [{ chainId: 42220, kind: "registry", status: "FAILED", reason: "insufficient fee balance" }];
    await assert.rejects(altana.grantAgentSession(kit(stub("partial", legs)), { permissions: perms, expiry: 1, sessionSigner: signer }), /session grant failed.*insufficient fee balance/);
  });

  test("revoke passes the session and returns the transaction hash", async () => {
    calls.length = 0;
    const session = { walletAddress: A(0xa001), signer, publicKey: signer.publicKey, permissions: perms, expiry: 1_900_000_000 };
    const r = await altana.revokeAgentSession(kit(stub("granted")), session);
    assert.equal(r.transactionHash, "0x" + "cd".repeat(32));
    assert.equal(calls[0].name, "revokeSession");
    assert.equal(calls[0].args.session, session);
    assert.equal(calls[0].args.chainId, 42220);
  });

  test("a persisted session holds NO key material; restoring needs the right key and refuses the wrong one", () => {
    const session = { walletAddress: A(0xa001), signer, publicKey: signer.publicKey, permissions: perms, expiry: 1_900_000_000 };
    const json = altana.persistSession(session);
    assert.ok(!json.includes(sessionKey.slice(2)) && !json.includes(sessionKey), "the private key is not in the stored JSON");
    assert.ok(!/privateKey|secret|signDigest/i.test(json));
    const back = altana.restoreSession(json, sessionKey as Hex);
    assert.equal(back.walletAddress, A(0xa001));
    assert.equal(back.expiry, 1_900_000_000);
    assert.deepEqual(back.permissions.calls?.map((c: any) => c.signature).sort(), [...AGENT_SIGNATURES].sort());
    assert.equal(back.permissions.spend?.[0].limit, perms.spend[0].limit, "bigint limits survive the JSON round trip");
    assert.throws(() => altana.restoreSession(json, generatePrivateKey()), /./, "a different key must be refused");
  });
});
