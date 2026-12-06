// Read-only against the REAL Altana relay (no funds, no transaction): which fee tokens does it accept on this chain, and does it ACCEPT the exact
// session permissions Mandate would grant (a quote of the grant and of the revoke, with the cost and what balance would be needed)?
// This answers "will the real thing reject our format?" before any money is involved. Usage: npm run altana:quote [-- --network celo|celo-sepolia]
import "../src/kit/config.js";
import { CELO, CELO_SEPOLIA, createClient, signerFromPrivateKey } from "@altananetwork/sdk";
import { getAddress, type Address, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { LOCALS, STABLES } from "../src/kit/config.js";
import { AGENT_SIGNATURES } from "../src/core/routerAbi.js";
import { deriveConfig, sessionPermissions } from "../src/core/setup.js";
import type { Mandate } from "../src/kit/store.js";

const net = process.argv.includes("--network") ? process.argv[process.argv.indexOf("--network") + 1] : "celo";
const cfg = net === "celo" ? CELO : CELO_SEPOLIA;
const j = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
const key = (n: string) => { const v = process.env[n]; return (v ? (v.startsWith("0x") ? v : `0x${v}`) : generatePrivateKey()) as Hex; };
let bad = 0;
const row = (ok: boolean, what: string, detail: string) => { console.log(`${ok ? "ok  " : "FAIL"}  ${what}: ${detail}`); if (!ok) bad++; };

const client = createClient({ chains: [cfg], defaultChainId: cfg.chainId, agentIdentity: false });
console.log(`Altana relay ${cfg.relayUrl} for chain ${cfg.chainId}\n`);

// 1. which tokens can pay the relay fee?
const fc = await client.feeCurrencies({ chainId: cfg.chainId });
console.log(`accepted fee currencies (${fc.currencies.length}):`);
for (const c of fc.currencies) console.log(`  - ${c.symbol} ${c.address}${c.isNative ? " (native)" : ""} decimals ${c.decimals}`);
if (net === "celo") {
  const usdt = fc.currencies.find((c) => c.address.toLowerCase() === STABLES.USDT.address.toLowerCase());
  row(!!usdt, "USDT is an accepted relay fee token", usdt ? `${usdt.symbol}` : `NOT in the list: LivePort's feeToken (USDT) would be rejected. Accepted: ${fc.currencies.map((c) => c.symbol).join(", ")}`);
}

// 2. the exact permissions Mandate would grant
const ROUTER = getAddress("0x00000000000000000000000000000000000007a1"); // placeholder: only the encoding is under test
const DESK = getAddress("0x00000000000000000000000000000000000de5c1");
const tokens = net === "celo" ? { usdt: STABLES.USDT.address, local: { NGN: LOCALS.NGN.address, IDR: LOCALS.IDR.address } } : { usdt: getAddress("0x00000000000000000000000000000000000a0001"), local: { NGN: getAddress("0x00000000000000000000000000000000000a0002") } };
const mandate: Mandate = { id: "quote", createdAt: 0, ownerWallet: DESK, label: "quote", status: "active", dailyCapUsd: 500, perReleaseMaxUsd: 250, expiresAt: Math.floor(Date.now() / 1000) + 30 * 86_400,
  payees: [{ id: "a", label: "A", address: getAddress("0x00000000000000000000000000000000000000a1"), currency: "NGN", maxPerPayoutUsd: 200 }] };
const onchain = deriveConfig(mandate, DESK, tokens as never, { NGN: 1500 });
const feeToken = net === "celo" ? (fc.currencies.find((c) => c.address.toLowerCase() === STABLES.USDT.address.toLowerCase())?.address as Address | undefined) : undefined;
const perms = sessionPermissions(ROUTER, onchain, AGENT_SIGNATURES, { ...(feeToken ? { token: feeToken } : {}), limit: feeToken ? 5_000_000n : 10n ** 17n });
// A quote PROVISIONS the account at the relay with an EIP-7702 authorization at the EOA's current nonce; after that, one plain transaction
// from the EOA makes every relayed call fail ("invalid auth item nonce"). So the default is a throwaway owner: the encoding and the fee are
// what is under test. --as-owner quotes for TEST_OWNER (to see its real balance needs) and then that key must send nothing but relayed calls.
const asOwner = process.argv.includes("--as-owner");
const ownerSigner = signerFromPrivateKey(asOwner ? key("TEST_OWNER_PRIVATE_KEY") : generatePrivateKey());
const sessionSigner = signerFromPrivateKey(key("SESSION_PRIVATE_KEY"));
const wallet = { address: ownerSigner.address as Address };
console.log(`\nowner wallet ${wallet.address} (${asOwner ? "TEST_OWNER: it is now provisioned at the relay; send it NO plain transaction before its first relayed call" : "a throwaway key: the real owner is not provisioned by this check"}); session key ${sessionSigner.address}`);

try {
  const q = await client.quoteGrantSession({ wallet: wallet as never, signer: ownerSigner, chainId: cfg.chainId, permissions: perms, expiry: mandate.expiresAt, sessionSigner, ...(feeToken ? { feeToken } : {}) });
  row(true, "the relay ACCEPTED the grant (quote returned)", `${q.lines.length} step(s)`);
  if (process.argv.includes("--verbose")) console.log(j(q));
  for (const l of q.lines) console.log(`  - ${l.kind} on ${l.chainId}: payer ${l.payer}, fee ${l.fee ?? "?"} in ${l.feeToken}, needed ${l.needed}${l.reason ? `, note: ${l.reason}` : ""}`);
  console.log(j({ balances: (q as { balances?: unknown }).balances ?? null }).slice(0, 900));
} catch (e) { row(false, "grant quote", (e as Error).message.split("\n")[0].slice(0, 300)); }

try {
  const session = { walletAddress: wallet.address, signer: sessionSigner, publicKey: sessionSigner.publicKey, permissions: perms, expiry: mandate.expiresAt };
  const q = await client.quoteRevokeSession({ wallet: wallet as never, signer: ownerSigner, session: session as never, chainId: cfg.chainId });
  row(true, "the relay ACCEPTED the revoke (quote returned)", `${q.lines.length} step(s)`);
} catch (e) { row(false, "revoke quote", (e as Error).message.split("\n")[0].slice(0, 300)); }

console.log(bad ? `\n${bad} problem(s): fix before spending anything` : "\nthe relay accepts our permissions and our fee token; nothing was sent");
process.exit(bad ? 1 : 0);
