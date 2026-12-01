// Validate the WHOLE environment at boot and list every problem at once. Fail closed: a bad or missing setting is an error, never a guess.
// Never prints a secret: messages name variables, not values. Mainnet needs an explicit ALLOW_MAINNET=1.
import { toDataSuffix } from "@celo/attribution-tags";
import { isAddress } from "viem";

export interface StartupReport { ok: boolean; errors: string[]; warnings: string[]; notes: string[] }
type Env = Record<string, string | undefined>;

const isKey = (v?: string) => !!v && /^(0x)?[0-9a-fA-F]{64}$/.test(v);
const norm = (v: string) => v.toLowerCase().replace(/^0x/, "");

export function validateStartup(env: Env, opts: { fileExists?: (path: string) => boolean } = {}): StartupReport {
  const errors: string[] = [], warnings: string[] = [], notes: string[] = [];
  const fileExists = opts.fileExists ?? (() => false);
  if (env.SIM === "1") return { ok: true, errors, warnings, notes: ["SIMULATION mode: no live checks (an in-memory chain, never evidence)"] };

  const network = env.NETWORK ?? "celo";
  if (network !== "celo" && network !== "celo-sepolia") errors.push(`NETWORK must be celo or celo-sepolia (got "${network}")`);
  const mainnet = network === "celo";
  if (mainnet && env.ALLOW_MAINNET !== "1") errors.push("refusing to start on Celo mainnet without ALLOW_MAINNET=1 (an explicit decision: real money, and untagged transactions are never credited)");

  // keys: present, well formed, and the agent's session key must NOT be the desk key (least authority)
  for (const k of ["AGENT_PRIVATE_KEY", "SESSION_PRIVATE_KEY"] as const) {
    if (!env[k]) errors.push(`${k} is missing (npm run wallet:new)`);
    else if (!isKey(env[k])) errors.push(`${k} is not a 32-byte hex key`);
  }
  if (isKey(env.AGENT_PRIVATE_KEY) && isKey(env.SESSION_PRIVATE_KEY) && norm(env.AGENT_PRIVATE_KEY!) === norm(env.SESSION_PRIVATE_KEY!)) errors.push("SESSION_PRIVATE_KEY must differ from AGENT_PRIVATE_KEY (the session key may only call the router; the desk key moves funds in flight)");

  // the hackathon tag: required and valid on mainnet
  if (mainnet) {
    if (!env.ATTRIBUTION_CODE) errors.push("ATTRIBUTION_CODE is missing: every counted mainnet transaction must carry the tag, and there is no backfill");
    else { try { toDataSuffix(env.ATTRIBUTION_CODE); } catch { errors.push("ATTRIBUTION_CODE is not a valid attribution code"); } }
  }

  // the router
  if (env.ROUTER_ADDRESS && !isAddress(env.ROUTER_ADDRESS)) errors.push("ROUTER_ADDRESS is not an address");
  if (mainnet && !env.ROUTER_ADDRESS && !fileExists("deployments/celo.json")) errors.push("no router: set ROUTER_ADDRESS or deploy it (npm run deploy:router writes deployments/celo.json)");
  if (!mainnet && network === "celo-sepolia" && !fileExists("deployments/celo-sepolia.json")) errors.push("deployments/celo-sepolia.json is missing: run npm run sepolia:e2e first");

  // operator route
  if (env.ADMIN_TOKEN !== undefined && env.ADMIN_TOKEN !== "" && env.ADMIN_TOKEN.length < 24) errors.push("ADMIN_TOKEN is shorter than 24 characters");

  // the Gateway
  if (env.GATEWAY === "1") {
    if (env.SELF_ENABLED !== "1") warnings.push("GATEWAY=1 without SELF_ENABLED=1: every proposal will be refused (fail closed)");
    const key = !!env.X402_API_KEY, to = !!env.X402_PAY_TO;
    if (key !== to) errors.push("X402_API_KEY and X402_PAY_TO must be set together (the paid quote needs both)");
    if (to && !isAddress(env.X402_PAY_TO!)) errors.push("X402_PAY_TO is not an address");
    if (env.X402_PRICE_BASE !== undefined && env.X402_PRICE_BASE !== "" && !(/^\d+$/.test(env.X402_PRICE_BASE) && BigInt(env.X402_PRICE_BASE) > 0n)) errors.push("X402_PRICE_BASE must be a positive integer in 6-decimal base units");
    if (key && to && !mainnet) warnings.push("the paid quote route needs mainnet (it prices from Textile's preview): it will be off on a testnet");
    for (const n of ["GATEWAY_MAX_PROPOSALS", "GATEWAY_MAX_USD"]) if (env[n] !== undefined && env[n] !== "" && !(Number(env[n]) > 0)) errors.push(`${n} must be a positive number`);
  } else if (env.SELF_ENABLED === "1" || env.X402_API_KEY) warnings.push("SELF_ENABLED / X402_* are set but GATEWAY=1 is not: the Gateway is off and they are ignored");

  if (mainnet && /localhost|127\.0\.0\.1/.test(env.PUBLIC_URL ?? "http://localhost")) warnings.push("PUBLIC_URL points at localhost: judges cannot open the product");
  notes.push(`network ${network}${mainnet ? " (real money)" : " (test funds)"}`);
  return { ok: errors.length === 0, errors, warnings, notes };
}

/** Print the report (names only) and exit 1 if any error. */
export function enforceStartup(env: Env, opts: { fileExists?: (path: string) => boolean; exit?: (code: number) => never; log?: (s: string) => void } = {}): StartupReport {
  const log = opts.log ?? console.log, exit = opts.exit ?? ((c: number) => process.exit(c));
  const r = validateStartup(env, opts);
  for (const n of r.notes) log(`[startup] ${n}`);
  for (const w of r.warnings) log(`[startup] warning: ${w}`);
  for (const e of r.errors) log(`[startup] ERROR: ${e}`);
  if (!r.ok) { log(`[startup] ${r.errors.length} problem(s): not starting`); exit(1); }
  return r;
}
