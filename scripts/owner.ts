// The OWNER's tool. Runs on the owner's machine with the owner's key (OWNER_PRIVATE_KEY): the server can never do any of this.
//   npm run owner -- init --label "Acme DAO" --payees payees.json --daily 500 --release 250 --days 30 [--customer-name N --customer-role R --customer-consent]
//   npm run owner -- status
//   npm run owner -- pause | resume
//   npm run owner -- revoke --bundle mandate-bundle-<id>.json        (pauses on chain AND revokes the session key)
//   npm run owner -- extend --days 30
//   npm run owner -- add-payee --bundle F --label Ada --address 0x.. --currency NGN --max 200      /   remove-payee --bundle F --id ada
// NETWORK=celo (default) or celo-sepolia. payees.json: [{ "label": "Ada", "address": "0x..", "currency": "NGN", "maxPerPayoutUsd": 200 }]
import "../src/kit/config.js";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { getAddress, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadNetwork } from "../src/live/network.js";
import { adminExecute, grantAgentSession, openOwner, persistSession, revokeAgentSession, signerFromPrivateKey, type Call } from "../src/live/altana.js";
import { TESTNET_RATES } from "../src/live/livePort.js";
import { readPolicySnapshot } from "../src/core/chainPolicy.js";
import { ownerOps } from "../src/core/ownerOps.js";
import { AGENT_SIGNATURES } from "../src/core/routerAbi.js";
import { deriveConfig, sessionPermissions, setupCalls } from "../src/core/setup.js";
import { hashToken } from "../src/app.js";
import { validateBundle } from "../src/mandateBundle.js";
import { ACTIVE_CURRENCIES, LOCALS, type CurrencyCode } from "../src/kit/config.js";
import type { Mandate, Payee } from "../src/kit/store.js";
import { createPublicClient, http } from "viem";

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string, d?: string) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : d; };
const has = (name: string) => rest.includes(`--${name}`);
const die = (m: string): never => { console.error(`error: ${m}`); process.exit(1); };

const net = loadNetwork();
const keyVar = net.name === "celo" ? "OWNER_PRIVATE_KEY" : (process.env.OWNER_PRIVATE_KEY ? "OWNER_PRIVATE_KEY" : "TEST_OWNER_PRIVATE_KEY");
const rawKey = process.env[keyVar];
if (!rawKey) die(`${keyVar} is not set (it stays on this machine; this tool never prints it)`);
const ownerKey = (rawKey!.startsWith("0x") ? rawKey : `0x${rawKey}`) as Hex;
const ownerAddr = privateKeyToAccount(ownerKey).address;
const deskKey = process.env.AGENT_PRIVATE_KEY;
const deskAddr = deskKey ? privateKeyToAccount((deskKey.startsWith("0x") ? deskKey : `0x${deskKey}`) as Hex).address : undefined;
const pub = createPublicClient({ chain: net.chain, transport: http(net.rpcUrl) });
const feeToken = net.name === "celo" ? net.tokens.usdt : undefined;

const owner = await openOwner(net, ownerKey);
async function exec(label: string, calls: Call[], chunk = 6) {
  for (let i = 0; i < calls.length; i += chunk) {
    const r = await adminExecute(owner, calls.slice(i, i + chunk));
    if (r.status !== "CONFIRMED") die(`${label}: relay status ${r.status}`);
    console.log(`ok  ${label}${calls.length > chunk ? ` (part ${i / chunk + 1})` : ""}  tx ${r.transactionHash}  ${net.explorer}/tx/${r.transactionHash}`);
  }
}
const loadBundle = (f?: string) => { if (!f) die("--bundle <file> is required"); return JSON.parse(readFileSync(f!, "utf8")) as Record<string, any>; };
const saveBundle = (b: Record<string, any>) => { const f = `mandate-bundle-${b.id}.json`; writeFileSync(f, JSON.stringify(b, null, 2) + "\n"); console.log(`bundle written: ${f} (no secrets inside). Give it to the operator to import (POST /admin/mandates).`); };

async function rates(): Promise<Partial<Record<CurrencyCode, number>>> {
  if (net.venue.kind === "mock") return TESTNET_RATES;
  const textile = await import("../src/kit/textile.js");
  const out: Partial<Record<CurrencyCode, number>> = {};
  for (const c of ACTIVE_CURRENCIES) { const q = await textile.localPerUsd(c); if (q.ok) out[c] = q.rate; }
  return out;
}

if (cmd === "init") {
  const label = flag("label") ?? die("--label is required");
  const payeeFile = flag("payees") ?? die("--payees <file.json> is required");
  if (!deskAddr) die("AGENT_PRIVATE_KEY is not set: it identifies the desk wallet that will convert (the key itself is not used here)");
  const sessionKeyVar = process.env.SESSION_PRIVATE_KEY ?? die("SESSION_PRIVATE_KEY is not set (npm run wallet:new -- --name SESSION)");
  const sessionKey = (sessionKeyVar.startsWith("0x") ? sessionKeyVar : `0x${sessionKeyVar}`) as Hex;
  const daily = Number(flag("daily", "300")), release = Number(flag("release", String(Math.min(daily, 150)))), days = Number(flag("days", "30"));
  const now = Math.floor(Date.now() / 1000);
  const id = `${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}-${randomBytes(2).toString("hex")}`;
  const rawPayees = JSON.parse(readFileSync(payeeFile as string, "utf8")) as Partial<Payee>[];
  const payees: Payee[] = rawPayees.map((p, i) => ({ id: (p.label ?? `payee${i}`).toLowerCase().replace(/[^a-z0-9]+/g, "-"), label: String(p.label), address: getAddress(String(p.address)), currency: p.currency as CurrencyCode, maxPerPayoutUsd: Number(p.maxPerPayoutUsd ?? 200) }));
  const token = randomBytes(24).toString("base64url");
  const mandate: Mandate = { id, createdAt: Date.now(), ownerWallet: owner.wallet.address, label: label as string, payees, dailyCapUsd: daily, perReleaseMaxUsd: release, expiresAt: now + days * 86_400, status: "active", tokenHash: hashToken(token) };
  if (has("customer-name")) mandate.customer = { name: flag("customer-name")!, role: flag("customer-role", "owner")!, consent: has("customer-consent") };
  const check = validateBundle(mandate, now - 1); if (!check.ok) die(check.errors.join("; "));

  console.log(`network ${net.name} | owner wallet ${owner.wallet.address} | desk ${deskAddr} | router ${net.router}`);
  const cfg = deriveConfig(mandate, deskAddr!, net.tokens, await rates());
  console.log(`limits: release $${release}/payout, $${daily}/day; payees ${payees.length}; expires in ${days} days`);
  await exec("one-time setup (configure, payees, limits, approvals)", setupCalls(net.router, cfg));
  const fee = net.name === "celo" ? { token: net.tokens.usdt, limit: 1_000_000n } : { limit: parseEther("0.3") };
  const g = await grantAgentSession(owner, { permissions: sessionPermissions(net.router, cfg, AGENT_SIGNATURES, fee), expiry: mandate.expiresAt, sessionSigner: signerFromPrivateKey(sessionKey), ...(feeToken ? { feeToken } : {}) });
  console.log(`ok  agent session granted  tx ${g.transactionHash}`);
  const bundle = { ...mandate, sessionSerialized: persistSession(g), grantTx: g.transactionHash };
  saveBundle(bundle);
  console.log(`\nOWNER TOKEN (shown once, store it safely; only its hash is in the bundle):\n  ${token}`);
} else if (cmd === "status") {
  const tokens = [net.tokens.usdt, ...Object.values(net.tokens.local).filter((a): a is Address => !!a)];
  const now = Math.floor(Date.now() / 1000);
  const p = await readPolicySnapshot(pub as never, net.router, getAddress(ownerAddr), { payees: [], tokens, refs: [] }, now);
  console.log(`owner ${ownerAddr}\nrouter ${net.router}\nconfigured: ${p.expiresAt > 0} | paused: ${p.paused} | desk: ${p.desk} | expires: ${p.expiresAt ? new Date(p.expiresAt * 1000).toISOString() : "-"}`);
  for (const [t, l] of p.releaseLimit) console.log(`release limit ${t}: ${l.perTxMax}/payout, ${l.dailyMax}/day`);
  for (const [t, l] of p.payLimit) console.log(`payout limit ${t}: ${l.perTxMax}/payout, ${l.dailyMax}/day`);
} else if (cmd === "pause") await exec("PAUSED (all releases and payouts refused)", ownerOps.pause(net.router));
else if (cmd === "resume") await exec("resumed", ownerOps.resume(net.router));
else if (cmd === "revoke") {
  const b = loadBundle(flag("bundle"));
  await exec("paused on chain", ownerOps.pause(net.router));
  const s = JSON.parse(b.sessionSerialized) as { publicKey: Hex };
  const r = await revokeAgentSession(owner, s.publicKey);
  console.log(`ok  session key revoked  tx ${r.transactionHash}`);
  b.status = "revoked"; b.revokeTx = r.transactionHash; saveBundle(b);
} else if (cmd === "extend") {
  const p = await readPolicySnapshot(pub as never, net.router, getAddress(ownerAddr), { payees: [], tokens: [], refs: [] }, Math.floor(Date.now() / 1000));
  if (!p.desk) die("no mandate configured for this owner");
  await exec(`expiry extended by ${flag("days", "30")} days`, ownerOps.configure(net.router, p.desk!, Math.floor(Date.now() / 1000) + Number(flag("days", "30")) * 86_400));
  console.log("note: the Altana session has its own expiry; re-run `init`-style grant if the session is shorter than the mandate");
} else if (cmd === "add-payee") {
  const b = loadBundle(flag("bundle"));
  const currency = flag("currency") as CurrencyCode; if (!ACTIVE_CURRENCIES.includes(currency)) die(`--currency must be one of ${ACTIVE_CURRENCIES.join(", ")}`);
  const address = getAddress(flag("address") ?? die("--address is required"));
  const label = flag("label") ?? die("--label is required");
  await exec(`payee ${label} allowed on chain`, ownerOps.addPayees(net.router, [address]));
  b.payees.push({ id: label.toLowerCase().replace(/[^a-z0-9]+/g, "-"), label, address, currency, maxPerPayoutUsd: Number(flag("max", "200")) });
  void LOCALS; saveBundle(b);
} else if (cmd === "remove-payee") {
  const b = loadBundle(flag("bundle"));
  const p = (b.payees as Payee[]).find((x) => x.id === flag("id")) ?? die("unknown payee id");
  await exec(`payee ${p.label} removed on chain`, ownerOps.removePayees(net.router, [getAddress(p.address)]));
  b.payees = (b.payees as Payee[]).filter((x) => x.id !== p.id); saveBundle(b);
} else {
  console.log("commands: init | status | pause | resume | revoke | extend | add-payee | remove-payee   (see the header of scripts/owner.ts)");
  process.exit(cmd ? 1 : 0);
}
process.exit(0);
