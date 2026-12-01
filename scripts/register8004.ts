// Register Mandate's ERC-8004 identity from the agent (desk) wallet, then RE-CHECK it from the chain. Uses an onchain data: URI (no hosting needed).
// Later (after deploy): npx tsx scripts/register8004.ts --set-uri <agentId>   (points the identity at https://<app>/agent.json)
import { AGENT, celoBalance, fmt } from "../src/kit/chain.js";
import { IDENTITY_REGISTRY, register, registrationFile, setAgentURI, toDataUri } from "../src/kit/identity.js";
import { ENV } from "../src/kit/config.js";
import { REGISTRIES, checkIdentity } from "../src/core/identity8004.js";
import { publicClient } from "../src/kit/chain.js";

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
