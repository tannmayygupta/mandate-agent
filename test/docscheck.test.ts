// The helpers behind check:numbers and check:evidence.
import { test } from "node:test";
import assert from "node:assert/strict";

const { findCounts, findHashes, findTxHashesInJson, parseAppCount, parseContractCount } = await import("../src/core/docsCheck.js");

test("counts are found only in the standard phrasing, with their line numbers", () => {
  const t = "intro\n| x | `npm test` | 115 app tests pass |\nand 51 contract tests; also 3 contract test files\nnothing: 999 tests pass";
  const c = findCounts(t);
  assert.deepEqual(c.app.map((x) => [x.value, x.line]), [[115, 2]]);
  assert.deepEqual(c.contract.map((x) => [x.value, x.line]), [[51, 3]], "'3 contract test files' is a file count, not a test count");
});

test("transaction hashes are found (64 hex only), lower-cased; shorter hex and addresses are ignored", () => {
  const h = "0x" + "ab".repeat(32);
  const t = `a ${h.toUpperCase().replace("0X", "0x")} b\naddress 0x8b5751D15b4e67334DFb74a818723bC4e4b05a3E\nshort 0x1234`;
  assert.deepEqual(findHashes(t).map((x) => [x.value, x.line]), [[h, 1]]);
});

test("in JSON evidence only transaction fields are cited: payment references and hashes inside error messages are not transactions", () => {
  const tx = `0x${"a".repeat(64)}`, ref = `0x${"b".repeat(64)}`, key = `0x${"c".repeat(64)}`, nested = `0x${"d".repeat(64)}`;
  const doc = JSON.stringify({ txs: [{ hash: tx }], payouts: [{ tx, ref }], steps: [{ detail: { message: `Key hash ${key} is unknown`, releaseTx: nested, releaseRef: ref } }] }, null, 2);
  assert.deepEqual(findTxHashesInJson(doc).map((x) => x.value).sort(), [tx, nested].sort());
  assert.ok(findTxHashesInJson(doc).every((x) => x.line > 0), "each cited hash points at a line");
  assert.deepEqual(findTxHashesInJson(`not json ${tx}`).map((x) => x.value), [tx], "a file that is not JSON falls back to the plain scan");
});

test("the real counts are read from the runners' own summary lines", () => {
  assert.equal(parseAppCount("ℹ tests 115\nℹ pass 115"), 115);
  assert.equal(parseContractCount("  51 passing (13s)"), 51);
  assert.equal(parseAppCount("nothing"), null);
  assert.equal(parseContractCount("nothing"), null);
});
