// Register Mandate's ERC-8004 identity from the agent (desk) wallet, then RE-CHECK it from the chain. Uses an onchain data: URI (no hosting needed).
//   npm run register8004                               Celo mainnet (the kit's tagged wallet)
//   npm run register8004 -- --network celo-sepolia     the official ERC-8004 testnet registry on Celo Sepolia (free test CELO)
// Later (after deploy): npx tsx scripts/register8004.ts --set-uri <agentId>   (points the identity at https://<app>/agent.json)
// The registry mints a NEW id on every register call, so a second run must not register again: the id is kept in
// evidence/<network>-identity.json and re-checked on chain; a recorded identity that the chain confirms is reused, never duplicated.
import "../src/kit/config.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celoSepolia } from "viem/chains";
import { REGISTRIES, buildRegistrationFile, checkIdentity, registerIdentity, setIdentityUri, toDataUri } from "../src/core/identity8004.js";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const network = arg("--network") ?? "celo";
const SOURCE = "https://github.com/tannmayygupta/mandate-agent";

if (network === "celo-sepolia") {
  const key = process.env.AGENT_PRIVATE_KEY; if (!key) { console.error("AGENT_PRIVATE_KEY missing in .env"); process.exit(2); }
  const account = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex);
  const rpc = process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org";
  const pub = createPublicClient({ chain: celoSepolia, transport: http(rpc) });
  const wallet = createWalletClient({ account, chain: celoSepolia, transport: http(rpc) });
  if ((await pub.getChainId()) !== 11142220) { console.error("the RPC is not Celo Sepolia (chain 11142220): refusing"); process.exit(2); }
  const reg = REGISTRIES["celo-sepolia"];
  const file = "evidence/celo-sepolia-identity.json";
  const publicUrl = process.env.PUBLIC_URL ?? "";
  const hosted = /^https:\/\//.test(publicUrl) && !/localhost|127\.0\.0\.1/.test(publicUrl);
  const regFile = (agentId?: bigint) => buildRegistrationFile({
    name: "Mandate (Celo Sepolia test identity)",
    description: "Testnet identity of Mandate, an agent that runs payroll from an owner-custodied Altana wallet through the PayoutRouter contract. Test network only: nothing here is mainnet activity.",
    baseUrl: hosted ? publicUrl : SOURCE, hosted, sourceUrl: SOURCE, payTo: account.address, registry: reg.identity, caip2: reg.caip2, agentId,
  });
  const prior = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { agentId: string; registerTx: Hex }) : null;
  let agentId: bigint, registerTx: Hex | undefined, setUriTx: Hex | undefined;
  if (prior) {
    agentId = BigInt(prior.agentId); registerTx = prior.registerTx;
    console.log(`identity ${agentId} is already recorded in ${file}: re-checking it on chain instead of registering a duplicate`);
  } else {
    const bal = await pub.getBalance({ address: account.address });
    if (bal === 0n) { console.error(`${account.address} has 0 test CELO on Celo Sepolia: fund it first`); process.exit(2); }
    const r = await registerIdentity(wallet, pub, reg.identity, toDataUri(regFile()));
    agentId = r.agentId; registerTx = r.hash;
    console.log(`REGISTERED on Celo Sepolia: agentId ${agentId}, tx ${registerTx}`);
    // recorded at once: if anything below fails, a re-run re-checks this id instead of minting a second one
    mkdirSync("evidence", { recursive: true });
    writeFileSync(file, JSON.stringify({ network: "celo-sepolia", chainId: 11142220, registry: reg.identity, agentId: agentId.toString(), owner: account.address, registerTx, note: "recorded right after registration; the URI update and checks had not run yet" }, null, 2) + "\n");
    // the first file cannot name its own id; write it back so the file and the chain agree
    setUriTx = await setIdentityUri(wallet, pub, reg.identity, agentId, toDataUri(regFile(agentId)));
    console.log(`registration file now names agent ${agentId}; tx ${setUriTx}`);
  }
  const checks = await checkIdentity(pub as never, { registry: reg.identity, caip2: reg.caip2, agentId, owner: account.address });
  for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"}  ${c.name}: ${c.detail}`);
  const blockOf = async (h?: Hex) => (h ? Number((await pub.getTransactionReceipt({ hash: h })).blockNumber) : undefined);
  mkdirSync("evidence", { recursive: true });
  writeFileSync(file, JSON.stringify({
    network: "celo-sepolia", chainId: 11142220, registry: reg.identity, agentId: agentId.toString(), owner: account.address,
    registerTx, registerBlock: await blockOf(registerTx), ...(setUriTx ? { setUriTx, setUriBlock: await blockOf(setUriTx) } : prior ? { setUriTx: (prior as { setUriTx?: Hex }).setUriTx } : {}),
    checkedAt: new Date().toISOString(), checks, explorer: `https://celo-sepolia.blockscout.com/tx/${registerTx}`,
  }, null, 2) + "\n");
  console.log(`wrote ${file}. Re-check any time: npm run verify:identity -- --network celo-sepolia --agent-id ${agentId}`);
  process.exit(checks.every((c) => c.ok) ? 0 : 1);
}

if (network !== "celo") { console.error(`unknown --network ${network} (use celo or celo-sepolia)`); process.exit(2); }
const { AGENT, celoBalance, fmt, publicClient } = await import("../src/kit/chain.js");
const { IDENTITY_REGISTRY, register, registrationFile, setAgentURI } = await import("../src/kit/identity.js");
const { ENV } = await import("../src/kit/config.js");

const setIdx = process.argv.indexOf("--set-uri");
if (setIdx > -1) {
  const id = BigInt(process.argv[setIdx + 1]);
  const uri = `${ENV.publicUrl.replace(/\/$/, "")}/agent.json`;
  const h = await setAgentURI(id, uri);
  console.log("agentURI updated ->", uri, "tx", h);
  process.exit(0);
}

console.log("wallet:", AGENT, "CELO:", fmt(await celoBalance(), 18));
const { agentId, hash } = await register(toDataUri(registrationFile()));
console.log("REGISTERED. agentId =", agentId.toString(), "tx", hash);
// the first file has no `registrations` entry yet (the id is unknown before registering): write it back, then verify from the chain
const h2 = await setAgentURI(agentId, toDataUri(registrationFile(agentId)));
console.log("registration file now names the agent id; tx", h2);
const checks = await checkIdentity(publicClient as never, { registry: IDENTITY_REGISTRY, caip2: REGISTRIES.celo.caip2, agentId, owner: AGENT });
for (const c of checks) console.log(`${c.ok ? "ok  " : "FAIL"}  ${c.name}: ${c.detail}`);
console.log("Add to .env and Railway variables:  AGENT_ID=" + agentId.toString());
console.log("View: https://www.8004scan.io  (registry", IDENTITY_REGISTRY + ")");
process.exit(checks.every((c) => c.ok) ? 0 : 1);
