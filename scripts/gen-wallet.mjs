// Creates a wallet and stores the key ONLY in the local .env (git-ignored). Prints the PUBLIC address only.
//   npm run wallet:new                      -> agent wallet   (AGENT_PRIVATE_KEY / AGENT_ADDRESS)
//   npm run wallet:new -- --name TEST_OWNER -> any named wallet (TEST_OWNER_PRIVATE_KEY / TEST_OWNER_ADDRESS)
// Refuses to overwrite an existing wallet.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const i = process.argv.indexOf("--name");
const name = (i > -1 ? process.argv[i + 1] : "AGENT").toUpperCase().replace(/[^A-Z0-9_]/g, "_");
const KEY = `${name}_PRIVATE_KEY`;
const ADDR = `${name}_ADDRESS`;

const envPath = new URL("../.env", import.meta.url);
let env = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";

const existing = env.match(new RegExp(`^${KEY}=(.+)$`, "m"));
if (existing && existing[1].trim()) {
  console.log(`${name} wallet already exists in .env. Not overwriting it.`);
  console.log("Address:", env.match(new RegExp(`^${ADDR}=(.*)$`, "m"))?.[1] ?? "(unknown)");
  process.exit(0);
}

const key = generatePrivateKey();
const account = privateKeyToAccount(key);
const setLine = (k, v) => {
  const re = new RegExp(`^${k}=.*$`, "m");
  env = re.test(env) ? env.replace(re, `${k}=${v}`) : env + (env && !env.endsWith("\n") ? "\n" : "") + `${k}=${v}\n`;
};
setLine(KEY, key);
setLine(ADDR, account.address);
writeFileSync(envPath, env, { mode: 0o600 });

console.log(`${name} wallet created. Key saved to .env only (never printed).`);
console.log("Public address:", account.address);
