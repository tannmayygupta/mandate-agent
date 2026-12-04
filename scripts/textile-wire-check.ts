// Read-only: ask Textile for ONE real firm quote and check its shape against what the engine assumes. Broadcasts NOTHING and needs no funds.
// The desk key only signs the EIP-712 proof of control (a login message) if Textile asks for it. Nothing here moves money.
// Usage: npm run textile:wire   (mainnet; $1 USDT -> cNGN by default)
import { parseUnits, toFunctionSelector } from "viem";
import { STABLES, LOCALS, TEXTILE_REACTOR, type CurrencyCode } from "../src/kit/config.js";

const code = (process.argv[2] ?? "NGN") as CurrencyCode;
const { requestFirm, TextileError } = await import("../src/kit/textile.js");
const { AGENT } = await import("../src/kit/chain.js");
const local = LOCALS[code];
if (!local) { console.log(`unknown currency ${code}`); process.exit(1); }

let bad = 0;
const row = (ok: boolean, what: string, detail: string) => { console.log(`${ok ? "ok  " : "FAIL"}  ${what}: ${detail}`); if (!ok) bad++; };
const sel = (d: string) => d.slice(0, 10);

console.log(`firm quote request: sell $1 USDT -> ${local.symbol}, taker = desk ${AGENT} (no transaction will be sent)\n`);
try {
  const q = await requestFirm(STABLES.USDT.address, local.address, parseUnits("1", 6));
  row(true, "Textile returned a firm quote", `rfqId ${q.rfqId}`);
  row(q.takerPays <= parseUnits("1", 6), "taker pays no more than offered", `${q.takerPays} of ${parseUnits("1", 6)}`);
  row(q.buyAmount > 0n, "buy amount", `${q.buyAmount} base units of ${local.symbol} (${Number(q.buyAmount) / 10 ** local.decimals})`);
  row(q.expiresAt - Date.now() > 0, "quote is live", `${Math.round((q.expiresAt - Date.now()) / 1000)}s left`);
  row(q.reactor === TEXTILE_REACTOR, "quote reactor equals our pinned TEXTILE_REACTOR", `${q.reactor} vs ${TEXTILE_REACTOR}`);
  row(q.swap.to === TEXTILE_REACTOR, "swap transaction target equals our pinned reactor", `swap.to ${q.swap.to}`);
  console.log(`      swap selector ${sel(q.swap.data)}, value ${q.swap.value}, calldata ${(q.swap.data.length - 2) / 2} bytes`);
  if (q.approval) console.log(`      approval target ${q.approval.to}, selector ${sel(q.approval.data)} (reactor-pinned: ${q.approval.to === STABLES.USDT.address ? "token contract" : q.approval.to})`);
  else console.log("      no approval transaction is returned (allowance is handled by the client)");
  console.log(`      known selectors: ERC-20 transfer ${toFunctionSelector("transfer(address,uint256)")}, approve ${toFunctionSelector("approve(address,uint256)")}`);
  row(q.swap.data.slice(0, 10) !== toFunctionSelector("transfer(address,uint256)"), "the swap is not a plain token transfer", "selector check");
  console.log("\nnothing was sent. The quote lapses unused.");
} catch (e) {
  const te = e as InstanceType<typeof TextileError>;
  row(false, "Textile firm quote", `${te.message.slice(0, 300)}${te.status ? ` (HTTP ${te.status}${te.reason ? `, reason ${te.reason}` : ""})` : ""}`);
}
process.exit(bad ? 1 : 0);
