// Register an agent with Self Agent ID. A HUMAN scans a real passport in the Self app (mock passports work on testnet only).
// This script shows the scan link, waits, and saves the agent's key to .env WITHOUT printing it.
// Usage: npm run self:register [-- --network mainnet|testnet] [--mode wallet-free|linked] [--human 0xYourWallet] [--age 18]
import "../src/kit/config.js";
import { appendFileSync } from "node:fs";
import { requestRegistration } from "@selfxyz/agent-sdk";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const network = (arg("--network") ?? "mainnet") as "mainnet" | "testnet";
const mode = (arg("--mode") ?? "wallet-free") as "wallet-free" | "linked";
const human = arg("--human");
if (mode === "linked" && !human) { console.error("linked mode needs --human 0xYourWalletAddress (the wallet that will own the agent NFT)"); process.exit(2); }
const minimumAge = Number(arg("--age") ?? 0) as 0 | 18 | 21;

console.log(`requesting a ${mode} registration on Self Agent ID (${network})...`);
const session = await requestRegistration({ mode, network, ...(human ? { humanAddress: human } : {}), disclosures: { minimumAge, ofac: false } });
console.log("\nOpen the Self app on your phone and scan, or open this link on the phone:\n");
console.log("  deep link:", session.deepLink);
console.log("  QR image :", session.scanUrl);
for (const l of session.humanInstructions ?? []) console.log("  -", l);
console.log(`\nwaiting (up to ${Math.round(session.timeRemainingMs / 60000)} minutes)...`);
const result = await session.waitForCompletion({ timeoutMs: session.timeRemainingMs });
console.log(`\nREGISTERED. agentId = ${result.agentId}, agent address = ${result.agentAddress}`);

// the agent's key is returned once, for a limited time: save it to .env, never print it
try {
  const key = await session.exportKey();
  appendFileSync(".env", `\n# Self Agent ID agent key (${network}); never share\nSELF_AGENT_PRIVATE_KEY=${key}\nSELF_AGENT_ID=${result.agentId}\n`, { mode: 0o600 });
  console.log("agent key saved to .env as SELF_AGENT_PRIVATE_KEY (not printed). Put the agentId in the Loops submission.");
} catch (e) {
  console.log(`could not export the key (${(e as Error).message.split("\n")[0]}); in this mode the agent may use its own key`);
}
console.log(`Judges check: GET https://agent-api.self.xyz/api/agent/info/${network === "mainnet" ? 42220 : 11142220}/${result.agentId}`);
