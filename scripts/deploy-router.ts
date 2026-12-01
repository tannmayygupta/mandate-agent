// Deploy the PayoutRouter to Celo mainnet from the desk (agent) wallet, then record and verify it.
// Requires ATTRIBUTION_CODE (every counted transaction is tagged: the wallet client adds it) and a little gas on the desk wallet.
// Usage: npm run deploy:router [-- --dry]
import "../src/kit/config.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { keccak256 } from "viem";
import { loadArtifact } from "../src/live/artifacts.js";

const dry = process.argv.includes("--dry");
const art = loadArtifact("PayoutRouter.sol", "PayoutRouter");
const { walletClient, publicClient, AGENT, gasOpts } = await import("../src/kit/chain.js");

console.log(`deployer (desk): ${AGENT}`);
const gas = await publicClient.estimateGas({ account: AGENT, data: art.bytecode, ...(await gasOpts()) } as never);
console.log(`estimated gas: ${gas} (the router has no constructor and holds no funds)`);
if (dry) { console.log("dry run: nothing sent"); process.exit(0); }

const hash = await walletClient.deployContract({ abi: art.abi, bytecode: art.bytecode, ...(await gasOpts()) } as never);
const rc = await publicClient.waitForTransactionReceipt({ hash });
if (rc.status !== "success" || !rc.contractAddress) throw new Error(`deployment failed: ${hash}`);
const onchain = await publicClient.getCode({ address: rc.contractAddress });
const same = keccak256(onchain ?? "0x") === keccak256(art.deployedBytecode);
console.log(`PayoutRouter: ${rc.contractAddress}\n tx: ${hash}\n on-chain runtime code equals the compiled artifact: ${same}`);
if (!same) throw new Error("on-chain code differs from the artifact");
mkdirSync("deployments", { recursive: true });
writeFileSync("deployments/celo.json", JSON.stringify({ router: rc.contractAddress, deployTx: hash, deployBlock: Number(rc.blockNumber), deployer: AGENT, chainId: 42220, solc: "0.8.28", optimizer: { enabled: true, runs: 200 }, evmVersion: "shanghai", runtimeCodeHash: keccak256(art.deployedBytecode) }, null, 2) + "\n");
console.log("recorded in deployments/celo.json");
