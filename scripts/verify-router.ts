// Anyone can run this: does the contract at the recorded address contain exactly the code compiled from contracts/PayoutRouter.sol?
// Usage: npm run verify:router [-- celo|celo-sepolia]
import "../src/kit/config.js";
import { createPublicClient, http, keccak256, getAddress } from "viem";
import { loadArtifact } from "../src/live/artifacts.js";
import { loadNetwork } from "../src/live/network.js";

const net = loadNetwork(process.argv[2] ?? "celo");
const art = loadArtifact("PayoutRouter.sol", "PayoutRouter");
const pub = createPublicClient({ chain: net.chain, transport: http(net.rpcUrl) });
const code = await pub.getCode({ address: net.router });
const ok = !!code && keccak256(code) === keccak256(art.deployedBytecode);
console.log(`${net.name} PayoutRouter ${getAddress(net.router)}\n  on-chain code hash: ${code ? keccak256(code) : "(no code)"}\n  compiled code hash: ${keccak256(art.deployedBytecode)}\n  ${ok ? "MATCH: the deployed contract is exactly this repository's source" : "MISMATCH"}`);
process.exit(ok ? 0 : 1);
