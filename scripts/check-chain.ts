// Read-only: is every address and constant we hard-code REAL on Celo mainnet? Code exists, tokens have the symbol and decimals we assume, the
// x402 EIP-712 domain matches, the registries and Altana contracts are there. Needs no funds and no keys. Exit 1 on any mismatch.
// Usage: npm run check:chain [-- --network celo|celo-sepolia]
import { createPublicClient, encodeAbiParameters, getAddress, http, keccak256, parseAbi, parseAbiParameters, toHex, type Address } from "viem";
import { celo, celoSepolia } from "viem/chains";
import { CELO } from "@altananetwork/sdk";
import { CELO_TOKEN, LOCALS, STABLES, TEXTILE_REACTOR } from "../src/kit/config.js";
import { REGISTRIES, identityAbi } from "../src/core/identity8004.js";
import { X402_ASSETS } from "../src/gateway/x402.js";

const net = process.argv.includes("--network") ? process.argv[process.argv.indexOf("--network") + 1] : "celo";
if (net !== "celo" && net !== "celo-sepolia") { console.log(`unknown network "${net}": use celo or celo-sepolia`); process.exit(1); }
const client = createPublicClient({
  chain: net === "celo" ? celo : celoSepolia,
  transport: http(net === "celo" ? process.env.CELO_RPC_URL ?? "https://forno.celo.org" : process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org"),
});
const erc20 = parseAbi(["function symbol() view returns (string)", "function name() view returns (string)", "function decimals() view returns (uint8)", "function version() view returns (string)", "function totalSupply() view returns (uint256)"]);

let bad = 0;
const row = (ok: boolean, what: string, detail: string) => { console.log(`${ok ? "ok  " : "FAIL"}  ${what}: ${detail}`); if (!ok) bad++; };
const hasCode = async (a: Address) => { const c = await client.getCode({ address: a }); return !!c && c !== "0x" ? Math.floor((c.length - 2) / 2) : 0; };
const read = async <T>(a: Address, fn: "symbol" | "name" | "decimals" | "version" | "totalSupply") => { try { return (await client.readContract({ address: a, abi: erc20, functionName: fn })) as T; } catch { return undefined as T | undefined; } };

const chainId = await client.getChainId();
console.log(`chain id ${chainId} at block ${await client.getBlockNumber()}\n`);
row(chainId === (net === "celo" ? 42220 : 11142220), "the RPC serves the network we asked for", `chain id ${chainId}`);

// The ERC-8004 registries: real code, the ERC-721 interface, and (the strong test) the real registry accepts OUR register() call.
// `register` is simulated with eth_call from an empty address: nothing is sent, nothing is minted, no funds are needed.
async function registryProbe(label: string, reg: { identity: Address; reputation: Address; caip2: string }) {
  const n = await hasCode(reg.identity);
  row(n > 0, `${label} ERC-8004 Identity Registry ${reg.identity}`, n ? `code ${n} bytes` : "NO CODE");
  row((await hasCode(reg.reputation)) > 0, `${label} ERC-8004 Reputation Registry ${reg.reputation}`, "code present");
  const erc165 = parseAbi(["function supportsInterface(bytes4) view returns (bool)"]);
  const is721 = await client.readContract({ address: reg.identity, abi: erc165, functionName: "supportsInterface", args: ["0x80ac58cd"] }).catch(() => undefined);
  row(is721 === true, `${label} identity registry is an ERC-721`, is721 === undefined ? "supportsInterface not answered" : String(is721));
  try {
    const sim = await client.simulateContract({ address: reg.identity, abi: identityAbi, functionName: "register", args: ["https://example.invalid/agent.json"], account: "0x1111111111111111111111111111111111111111" });
    row(typeof sim.result === "bigint", `${label} registry accepts register(agentURI) (simulated, nothing sent)`, `would return agentId ${String(sim.result)}`);
  } catch (e) { row(false, `${label} registry accepts register(agentURI) (simulated)`, (e as Error).message.split("\n")[0].slice(0, 200)); }
  const missing = await client.readContract({ address: reg.identity, abi: identityAbi, functionName: "ownerOf", args: [2n ** 200n] }).then(() => "answered", () => "reverts for a nonexistent id");
  row(missing === "reverts for a nonexistent id", `${label} ownerOf(nonexistent id)`, missing);
}

if (net === "celo-sepolia") {
  await registryProbe("Celo Sepolia", REGISTRIES["celo-sepolia"]);
  const t = X402_ASSETS.testnet;
  row((await hasCode(t.asset)) > 0, `x402 testnet asset ${t.asset}`, `code present (${t.name} v${t.version})`);
  console.log("\nTextile, the stablecoins and Altana's production contracts exist on Celo mainnet only; the Sepolia run uses mock tokens and a mock venue.");
  console.log(bad ? `\n${bad} problem(s)` : "\nthe Sepolia registries and x402 asset are real");
  process.exit(bad ? 1 : 0);
}

await registryProbe("Celo mainnet", REGISTRIES.celo);

// tokens we pay in and convert from. The Altana relay refuses to move a token whose symbol() is not a string (seen on Sepolia)
const hasSymbol = (s: unknown) => typeof s === "string" && s.length > 0;
for (const s of Object.values(STABLES)) {
  const n = await hasCode(s.address);
  const [sym, dec] = [await read<string>(s.address, "symbol"), await read<number>(s.address, "decimals")];
  row(n > 0 && Number(dec) === s.decimals && hasSymbol(sym), `${s.symbol} ${s.address}`, `code ${n} bytes, symbol "${sym}", decimals ${dec} (config ${s.decimals})`);
}
for (const l of Object.values(LOCALS)) {
  const n = await hasCode(l.address);
  const [sym, dec] = [await read<string>(l.address, "symbol"), await read<number>(l.address, "decimals")];
  row(n > 0 && Number(dec) === l.decimals && hasSymbol(sym), `${l.code} ${l.address}`, `code ${n} bytes, symbol "${sym}" (config ${l.symbol}), decimals ${dec} (config ${l.decimals})`);
  if (sym && String(sym).toLowerCase() !== l.symbol.toLowerCase()) row(false, `${l.code} symbol`, `chain says "${sym}", config says "${l.symbol}" (informational: a wrapper may use another ticker)`);
}

// the x402 EIP-712 domain for USDT (the name is NOT the ticker)
{
  const a = X402_ASSETS.mainnet;
  // the token may not expose version(): the definitive test is to recompute the domain separator from (name, version, chainId, token) and compare it with the token's own
  const name = await read<string>(a.asset, "name");
  const onchain = await client.readContract({ address: a.asset, abi: parseAbi(["function DOMAIN_SEPARATOR() view returns (bytes32)"]), functionName: "DOMAIN_SEPARATOR" }).catch(() => undefined);
  const computed = keccak256(encodeAbiParameters(parseAbiParameters("bytes32, bytes32, bytes32, uint256, address"), [keccak256(toHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")), keccak256(toHex(a.name)), keccak256(toHex(a.version)), 42220n, a.asset]));
  row(name === a.name && onchain === computed, `x402 domain for USDT`, onchain ? `chain name "${name}"; the domain separator recomputed from ("${a.name}", "${a.version}", 42220, token) ${onchain === computed ? "EQUALS" : "DIFFERS from"} the token's own` : `token has no DOMAIN_SEPARATOR(): cannot verify the x402 domain from the chain`);
}

// venues, registries, Altana
const contracts: [string, Address][] = [
  ["Textile LimitOrderReactor", TEXTILE_REACTOR],
  ["CELO token (ERC-20 duality)", CELO_TOKEN],
  ["ERC-8004 Identity Registry", REGISTRIES.celo.identity],
  ["ERC-8004 Reputation Registry", REGISTRIES.celo.reputation],
  ["Self Agent ID registry", getAddress("0xaC3DF9ABf80d0F5c020C06B04Cced27763355944")],
  ["Permit2", getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3")],
  ["Altana KeyStore", getAddress("0x83b30935f36d6ccf9B1ec3b5E47F2866b97cd27c")],
  ["Altana KeyStoreController", getAddress("0x47bA5fc2A5b0CcB24BA3fAC9D4B59400eE9fd1D6")],
  ["Altana/Celo attribution Orchestrator", getAddress("0xAF140d0416A994Aebb3fA6212B16CE6700f09751")],
];
for (const [name, a] of contracts) { const n = await hasCode(a); row(n > 0, name, `${a} ${n ? `code ${n} bytes` : "NO CODE"}`); }

// what the Altana SDK itself says about Celo must equal what the event page says
{
  const c = CELO as unknown as { relayUrl?: string; keyStore?: { address?: Address }; keystore?: { address?: Address } };
  console.log(`\nAltana SDK CELO config keys: ${Object.keys(CELO as object).join(", ")}`);
  row(!!c.relayUrl, "Altana SDK relay url", String(c.relayUrl));
}

console.log(bad ? `\n${bad} problem(s)` : "\nevery hard-coded address and constant is real on Celo mainnet");
process.exit(bad ? 1 : 0);
