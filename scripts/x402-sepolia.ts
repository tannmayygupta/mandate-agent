// x402 on Celo Sepolia with every real piece: our gateway's /x402/quote route behind the real paywall (testnet asset parameters),
// the x402 SDK's buyer signing an EIP-3009 authorization, and Celo's HOSTED Sepolia facilitator (api.x402.sepolia.celo.org) verifying
// and settling it. Then the settlement is checked on chain: receipt, sender, and the USDC Transfer from the buyer to the PayTo.
// The buyer pays in Circle's test USDC (faucet.circle.com, Celo Sepolia) and needs no CELO: the facilitator pays the gas.
// The quote's rate is a fixed testnet table (Textile has no testnet); what this proves is the payment path, not the price.
// Usage: npm run x402:sepolia [-- --buyer TEST_OWNER]          writes evidence/celo-sepolia-x402.json
import "../src/kit/config.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { createPublicClient, getAddress, http, parseAbi, parseEventLogs, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celoSepolia } from "viem/chains";
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { ExactEvmScheme as ClientScheme } from "@x402/evm/exact/client";
import { createApp } from "../src/app.js";
import { X402_ASSETS, realFacilitator, x402Gate } from "../src/gateway/x402.js";
import { closedIdentityGate } from "../src/gateway/identity.js";
import { PersonLimiter } from "../src/gateway/limits.js";
import { TESTNET_RATES } from "../src/live/livePort.js";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const keyOf = (name: string) => { const v = process.env[`${name}_PRIVATE_KEY`]; if (!v) throw new Error(`${name}_PRIVATE_KEY missing in .env`); return (v.startsWith("0x") ? v : `0x${v}`) as Hex; };
const buyerName = arg("--buyer") ?? "TEST_OWNER";
const buyer = privateKeyToAccount(keyOf(buyerName));
const payTo = privateKeyToAccount(keyOf("AGENT")).address; // the agent wallet: the same address the ERC-8004 identity names as payTo
const A = X402_ASSETS.testnet, PRICE = 10_000n; // $0.01
const rpc = process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org";
const pub = createPublicClient({ chain: celoSepolia, transport: http(rpc) });
if ((await pub.getChainId()) !== 11142220) { console.log("the RPC is not Celo Sepolia (chain 11142220): refusing"); process.exit(2); }
const erc = parseAbi(["function balanceOf(address) view returns (uint256)", "event Transfer(address indexed from, address indexed to, uint256 value)"]);
const bal = (a: `0x${string}`) => pub.readContract({ address: A.asset, abi: erc, functionName: "balanceOf", args: [a] });

const before = { buyer: await bal(buyer.address), payTo: await bal(payTo) };
console.log(`buyer ${buyer.address} (${buyerName}): ${before.buyer} USDC base units; PayTo ${payTo}: ${before.payTo}`);
if (before.buyer < PRICE) { console.log(`the buyer needs at least ${PRICE} base units of test USDC: claim it at https://faucet.circle.com (network Celo Sepolia) for ${buyer.address}`); process.exit(2); }

const payment = x402Gate({ net: "testnet", payTo, priceBase: PRICE.toString(), path: "/x402/quote", description: "Indicative USD to local-stablecoin quote (Celo Sepolia test)", facilitator: realFacilitator(process.env.X402_API_KEY, "testnet") });
const app = createApp({
  mode: "live", network: "celo-sepolia", portFor: () => { throw new Error("no mandate is used by this check"); },
  gateway: { identity: closedIdentityGate(), limiter: new PersonLimiter({}, { maxProposalsPerDay: 1, maxUsd6PerDay: 1n }), payment, rates: async (code) => ({ ok: !!TESTNET_RATES[code], rate: TESTNET_RATES[code] ?? 0, source: "fixed Celo Sepolia test rate (Textile has no testnet)" }) },
});
const client = new x402Client();
client.register("eip155:*", new ClientScheme(buyer));
const local = (async (i: RequestInfo | URL, init?: RequestInit) => app.fetch(new Request(i, init))) as typeof fetch;
const URL_ = "http://gateway.local/x402/quote?usd=100&currency=NGN";

const unpaid = await local(URL_);
const required = JSON.parse(Buffer.from(unpaid.headers.get("payment-required") ?? "", "base64").toString("utf8") || "{}");
console.log(`unpaid request: HTTP ${unpaid.status}; requires ${JSON.stringify(required.accepts?.[0] ?? null)}`);
const r = await wrapFetchWithPayment(local, client)(URL_);
const body = await r.text();
const hdr = r.headers.get("payment-response") ?? r.headers.get("x-payment-response");
const settlement = hdr ? JSON.parse(Buffer.from(hdr, "base64").toString("utf8")) : null;
console.log(`paid request: HTTP ${r.status}; settlement ${JSON.stringify(settlement)}`);

const checks: { name: string; ok: boolean; detail: string }[] = [];
const add = (name: string, ok: boolean, detail: string) => { checks.push({ name, ok, detail }); console.log(`${ok ? "ok  " : "FAIL"}  ${name}: ${detail}`); };
add("the unpaid request is refused with 402", unpaid.status === 402, `HTTP ${unpaid.status}`);
add("the 402 names the Celo Sepolia USDC, the price and our PayTo", !!required.accepts?.[0] && getAddress(required.accepts[0].asset) === A.asset && getAddress(required.accepts[0].payTo) === payTo && String(required.accepts[0].amount) === PRICE.toString() && required.accepts[0].network === A.network, JSON.stringify(required.accepts?.[0] ?? null));
add("the paid request is served", r.status === 200, `HTTP ${r.status}: ${body.slice(0, 160)}`);
add("the facilitator reports a settlement", settlement?.success === true && /^0x[0-9a-fA-F]{64}$/.test(settlement?.transaction ?? ""), JSON.stringify(settlement));
let receipt: Awaited<ReturnType<typeof pub.getTransactionReceipt>> | undefined;
if (settlement?.transaction) {
  receipt = await pub.waitForTransactionReceipt({ hash: settlement.transaction as Hex });
  add("the settlement transaction succeeded on Celo Sepolia", receipt.status === "success", `${settlement.transaction} block ${receipt.blockNumber}`);
  add("the facilitator sent it, not the buyer (the buyer needs no gas)", getAddress(receipt.from) !== getAddress(buyer.address), `from ${receipt.from}`);
  const moved = parseEventLogs({ abi: erc, logs: receipt.logs.filter((l) => getAddress(l.address) === A.asset), eventName: "Transfer" })
    .filter((l) => getAddress(l.args.from) === getAddress(buyer.address) && getAddress(l.args.to) === payTo);
  add("the receipt holds a USDC Transfer of exactly the price from the buyer to the PayTo", moved.length === 1 && moved[0].args.value === PRICE, moved.map((m) => `${m.args.value}`).join(", ") || "no such Transfer");
}
const after = { buyer: await bal(buyer.address), payTo: await bal(payTo) };
add("balances moved by exactly the price", before.buyer - after.buyer === PRICE && after.payTo - before.payTo === PRICE, `buyer -${before.buyer - after.buyer}, PayTo +${after.payTo - before.payTo}`);

mkdirSync("evidence", { recursive: true });
const out = "evidence/celo-sepolia-x402.json";
writeFileSync(out, JSON.stringify({
  network: "celo-sepolia", chainId: 11142220, facilitator: A.facilitatorUrl, asset: A.asset, price: PRICE.toString(), payTo, buyer: buyer.address,
  settlementTx: settlement?.transaction ?? null, settlementBlock: receipt ? Number(receipt.blockNumber) : null, facilitatorSender: receipt?.from ?? null,
  checkedAt: new Date().toISOString(), checks, explorer: settlement?.transaction ? `https://celo-sepolia.blockscout.com/tx/${settlement.transaction}` : null,
  note: "the quote's rate comes from a fixed testnet table (Textile has no testnet); the payment path is what this checks",
}, null, 2) + "\n");
console.log(`wrote ${out}`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
