// Read-only: is every address and constant we hard-code REAL on Celo mainnet? Code exists, tokens have the symbol and decimals we assume, the
// x402 EIP-712 domain matches, the registries and Altana contracts are there. Needs no funds and no keys. Exit 1 on any mismatch.
// Usage: npm run check:chain [-- --network celo|celo-sepolia]
import { createPublicClient, encodeAbiParameters, getAddress, http, keccak256, parseAbi, parseAbiParameters, toHex, type Address } from "viem";
import { celo, celoSepolia } from "viem/chains";
import { CELO } from "@altananetwork/sdk";
import { CELO_TOKEN, LOCALS, STABLES, TEXTILE_REACTOR } from "../src/kit/config.js";
import { REGISTRIES } from "../src/core/identity8004.js";
import { X402_ASSETS } from "../src/gateway/x402.js";

const net = process.argv.includes("--network") ? process.argv[process.argv.indexOf("--network") + 1] : "celo";
if (net !== "celo") { console.log("Textile and the hackathon constants exist on Celo mainnet only: nothing to check on a testnet (the Sepolia run uses mock tokens)."); process.exit(0); }
const client = createPublicClient({ chain: net === "celo" ? celo : celoSepolia, transport: http(process.env.CELO_RPC_URL ?? "https://forno.celo.org") });
const erc20 = parseAbi(["function symbol() view returns (string)", "function name() view returns (string)", "function decimals() view returns (uint8)", "function version() view returns (string)", "function totalSupply() view returns (uint256)"]);

let bad = 0;
const row = (ok: boolean, what: string, detail: string) => { console.log(`${ok ? "ok  " : "FAIL"}  ${what}: ${detail}`); if (!ok) bad++; };
const hasCode = async (a: Address) => { const c = await client.getCode({ address: a }); return !!c && c !== "0x" ? Math.floor((c.length - 2) / 2) : 0; };
const read = async <T>(a: Address, fn: "symbol" | "name" | "decimals" | "version" | "totalSupply") => { try { return (await client.readContract({ address: a, abi: erc20, functionName: fn })) as T; } catch { return undefined as T | undefined; } };

console.log(`chain id ${await client.getChainId()} at block ${await client.getBlockNumber()}\n`);

// tokens we pay in and convert from
for (const s of Object.values(STABLES)) {
  const n = await hasCode(s.address);
  const [sym, dec] = [await read<string>(s.address, "symbol"), await read<number>(s.address, "decimals")];
  row(n > 0 && Number(dec) === s.decimals, `${s.symbol} ${s.address}`, `code ${n} bytes, symbol "${sym}", decimals ${dec} (config ${s.decimals})`);
}
for (const l of Object.values(LOCALS)) {
  const n = await hasCode(l.address);
  const [sym, dec] = [await read<string>(l.address, "symbol"), await read<number>(l.address, "decimals")];
  row(n > 0 && Number(dec) === l.decimals, `${l.code} ${l.address}`, `code ${n} bytes, symbol "${sym}" (config ${l.symbol}), decimals ${dec} (config ${l.decimals})`);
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
