// Findings of the independent review that are pure logic: ambiguous money text, ambiguous payee names, and what boot recovery may sweep.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, type Address } from "viem";

process.env.SIM = "1";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "mandate-hardening-"));

const { parseUsd, parsePayroll } = await import("../src/core/planner.js");
const { validateBundle } = await import("../src/mandateBundle.js");
const { sweepDecision } = await import("../src/core/recovery.js");
type Mandate = import("../src/kit/store.js").Mandate;
type Plan = import("../src/kit/store.js").Plan;

describe("money text is never guessed", () => {
  test("a comma is a thousands separator only: '49,99' is refused, not turned into $4,999", () => {
    assert.equal(parseUsd("1,200.50"), 1_200_500_000n);
    assert.equal(parseUsd("$1,000"), 1_000_000_000n);
    assert.equal(parseUsd("12,345,678.9 USD"), 12_345_678_900_000n);
    for (const bad of ["49,99", "1,2", "12,34", "1,23.5", ",500", "1,000,00", "1,,000", "1.000,50"]) assert.equal(parseUsd(bad), null, `"${bad}" must be refused`);
    assert.equal(parseUsd("49.99"), 49_990_000n);
    assert.equal(parseUsd("0"), null); assert.equal(parseUsd("-5"), null); assert.equal(parseUsd("1e3"), null);
  });
  test("the same refusal reaches a payroll JSON string amount, with the line it came from", () => {
    const r = parsePayroll('[{"payee":"Ada","usd":"49,99"}]');
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.errors[0].reason, /invalid amount/);
  });
});

const A = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const bundle = (payees: unknown[]) => ({
  id: "acme", label: "Acme", ownerWallet: A(0xa001), dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: Math.floor(Date.now() / 1000) + 86_400, status: "active", tokenHash: "a".repeat(64), payees,
});
const payee = (id: string, label: string, n: number) => ({ id, label, address: A(n), currency: "NGN", maxPerPayoutUsd: 300 });

describe("a payroll line must never be able to mean two people", () => {
  test("distinct labels and ids pass", () => {
    assert.equal(validateBundle(bundle([payee("ada", "Ada", 10), payee("chidi", "Chidi", 11)])).ok, true);
  });
  test("two payees with the same label (any case), or a label equal to another payee's id, are refused", () => {
    let r = validateBundle(bundle([payee("p1", "Ada", 10), payee("p2", "ada", 11)]));
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.errors.join(" "), /share the name "ada"/);
    r = validateBundle(bundle([payee("ada", "Ada W", 10), payee("p2", "ADA", 11)]));
    assert.equal(r.ok, false, "a label that equals another payee's id would be matched first by id and pay the wrong person");
  });
  test("a payee whose own label and id are equal is fine", () => {
    assert.equal(validateBundle(bundle([payee("ada", "ada", 10)])).ok, true);
  });
});

const mandate = (id: string, active = true): Mandate => ({ id, createdAt: 0, ownerWallet: A(0xa001), label: id, status: active ? "active" : "revoked", payees: [], dailyCapUsd: 600, perReleaseMaxUsd: 400, expiresAt: 9e9, sessionSerialized: "{}" });
const plan = (id: string, state: Plan["state"]): Plan => ({ id, mandateId: "m", createdAt: 0, state, items: [], groups: [], totalUsd6: "0", source: "text" });

describe("boot recovery never moves one mandate's funds to another owner", () => {
  test("a plan in flight ANYWHERE blocks every sweep (the desk is shared)", () => {
    for (const state of ["executing", "approved", "attention"] as const) {
      const d = sweepDecision([mandate("A"), mandate("B")], [plan("pB", state)]);
      assert.equal(d.sweep, false);
      if (!d.sweep) assert.match(d.reason, /in flight|need attention/);
    }
    assert.equal(sweepDecision([mandate("A")], [plan("p", "attention")]).sweep, false);
  });
  test("with several active mandates the recipient is ambiguous: nothing is swept", () => {
    const d = sweepDecision([mandate("A"), mandate("B")], [plan("p1", "done")]);
    assert.equal(d.sweep, false);
    if (!d.sweep) assert.match(d.reason, /shared by 2 active mandates/);
  });
  test("exactly one active mandate and nothing in flight: sweep to that owner; finished and proposed plans do not block", () => {
    const d = sweepDecision([mandate("A"), mandate("old", false)], [plan("p1", "done"), plan("p2", "proposed"), plan("p3", "failed"), plan("p4", "partial")]);
    assert.equal(d.sweep, true);
    if (d.sweep) assert.equal(d.mandate.id, "A");
  });
  test("no active mandate: nothing to return funds to", () => {
    assert.equal(sweepDecision([mandate("old", false)], []).sweep, false);
    assert.equal(sweepDecision([], []).sweep, false);
  });
});
