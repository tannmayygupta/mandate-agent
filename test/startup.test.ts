// Startup guards: every problem listed at once, mainnet needs an explicit flag, no secret value is ever printed.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey } from "viem/accounts";

const { validateStartup, enforceStartup } = await import("../src/core/startup.js");

const k1 = generatePrivateKey(), k2 = generatePrivateKey();
const good = { NETWORK: "celo", ALLOW_MAINNET: "1", AGENT_PRIVATE_KEY: k1, SESSION_PRIVATE_KEY: k2, ATTRIBUTION_CODE: "celo_3117013300e2", ROUTER_ADDRESS: "0x0000000000000000000000000000000000000007" };

describe("startup guards", () => {
  test("a complete mainnet environment passes", () => {
    const r = validateStartup(good);
    assert.deepEqual(r.errors, []);
    assert.equal(r.ok, true);
  });

  test("simulation skips live checks and says so", () => {
    const r = validateStartup({ SIM: "1" });
    assert.equal(r.ok, true);
    assert.match(r.notes[0], /SIMULATION/);
  });

  test("mainnet without ALLOW_MAINNET=1 is refused even if everything else is right", () => {
    const r = validateStartup({ ...good, ALLOW_MAINNET: undefined });
    assert.equal(r.ok, false);
    assert.match(r.errors.join("\n"), /ALLOW_MAINNET=1/);
    assert.equal(validateStartup({ ...good, NETWORK: "celo-sepolia", ALLOW_MAINNET: undefined }, { fileExists: () => true }).ok, true, "a testnet does not need the flag");
  });

  test("every problem is listed at once, not one per run", () => {
    const r = validateStartup({ NETWORK: "mainnet-typo" });
    assert.ok(r.errors.length >= 3 && /NETWORK/.test(r.errors[0]), r.errors.join(" | ")); // the typo AND both missing keys, together
    const r2 = validateStartup({ NETWORK: "celo" });
    const text = r2.errors.join("\n");
    for (const re of [/ALLOW_MAINNET/, /AGENT_PRIVATE_KEY is missing/, /SESSION_PRIVATE_KEY is missing/, /ATTRIBUTION_CODE is missing/, /no router/]) assert.match(text, re);
  });

  test("the mainnet tag must be valid; malformed keys are rejected; the session key must differ from the desk key", () => {
    assert.match(validateStartup({ ...good, ATTRIBUTION_CODE: "NOT A CODE!" }).errors.join(), /not a valid attribution code/);
    assert.match(validateStartup({ ...good, AGENT_PRIVATE_KEY: "0x1234" }).errors.join(), /AGENT_PRIVATE_KEY is not a 32-byte hex key/);
    assert.match(validateStartup({ ...good, SESSION_PRIVATE_KEY: k1 }).errors.join(), /must differ from AGENT_PRIVATE_KEY/);
    assert.match(validateStartup({ ...good, SESSION_PRIVATE_KEY: k1.slice(2).toUpperCase() }).errors.join(), /must differ/, "0x prefix and case do not hide a reused key");
  });

  test("router address and deployment file are checked", () => {
    assert.match(validateStartup({ ...good, ROUTER_ADDRESS: "0xnope" }).errors.join(), /ROUTER_ADDRESS is not an address/);
    const { ROUTER_ADDRESS: _r, ...noRouter } = good;
    assert.match(validateStartup(noRouter, { fileExists: () => false }).errors.join(), /no router/);
    assert.equal(validateStartup(noRouter, { fileExists: (p) => p === "deployments/celo.json" }).ok, true);
  });

  test("the operator token must be long enough", () => {
    assert.match(validateStartup({ ...good, ADMIN_TOKEN: "short" }).errors.join(), /ADMIN_TOKEN/);
    assert.equal(validateStartup({ ...good, ADMIN_TOKEN: "x".repeat(24) }).ok, true);
  });

  test("gateway settings: x402 key and pay-to travel together, the price is a positive integer, Self off is called out", () => {
    const g = { ...good, GATEWAY: "1" };
    assert.match(validateStartup({ ...g, X402_API_KEY: "x402_abc" }).errors.join(), /set together/);
    assert.match(validateStartup({ ...g, X402_PAY_TO: "0x0000000000000000000000000000000000000009" }).errors.join(), /set together/);
    assert.match(validateStartup({ ...g, X402_API_KEY: "k", X402_PAY_TO: "not-an-address" }).errors.join(), /X402_PAY_TO is not an address/);
    assert.match(validateStartup({ ...g, X402_PRICE_BASE: "0" }).errors.join(), /positive integer/);
    assert.match(validateStartup({ ...g, X402_PRICE_BASE: "1.5" }).errors.join(), /positive integer/);
    assert.match(validateStartup({ ...g, GATEWAY_MAX_USD: "-3" }).errors.join(), /GATEWAY_MAX_USD/);
    const w = validateStartup(g);
    assert.equal(w.ok, true);
    assert.match(w.warnings.join(), /SELF_ENABLED/);
    assert.match(validateStartup({ ...good, SELF_ENABLED: "1" }).warnings.join(), /Gateway is off/);
  });

  test("a localhost PUBLIC_URL on mainnet is a warning, not a silent pass", () => {
    assert.match(validateStartup({ ...good, PUBLIC_URL: "http://localhost:3000" }).warnings.join(), /localhost/);
    assert.deepEqual(validateStartup({ ...good, PUBLIC_URL: "https://mandate.example.org" }).warnings, []);
  });

  test("enforceStartup logs names only (never a secret value) and exits 1 on any error", () => {
    const lines: string[] = [];
    let code: number | undefined;
    const env = { ...good, ALLOW_MAINNET: undefined, ADMIN_TOKEN: "secret-but-short" };
    enforceStartup(env, { log: (s) => lines.push(s), exit: ((c: number) => { code = c; return undefined as never; }) });
    assert.equal(code, 1);
    const out = lines.join("\n");
    assert.ok(!out.includes(k1) && !out.includes(k2) && !out.includes("secret-but-short"), "no secret value in the output");
    assert.match(out, /not starting/);
    code = undefined;
    enforceStartup(good, { log: () => undefined, exit: ((c: number) => { code = c; return undefined as never; }) });
    assert.equal(code, undefined, "a valid environment does not exit");
  });
});
