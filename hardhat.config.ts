import { defineConfig } from "hardhat/config";
import hardhatToolboxViem from "@nomicfoundation/hardhat-toolbox-viem";

// Contracts are compiled and tested locally (in-process EVM). Deployment to Celo is done by scripts/deploy-router.ts.
// `celoFork` is a LOCAL copy of real Celo mainnet state (no funds, nothing is sent to mainnet): `npm run test:fork` rehearses the whole
// flow against the real USDT, cNGN, IDRX and wBRL contracts. It reads from CELO_RPC_URL and is not part of `npm run test:contracts`.
export default defineConfig({
  plugins: [hardhatToolboxViem],
  solidity: {
    version: "0.8.28",
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "shanghai" },
  },
  // Celo mainnet is an OP-Stack chain Hardhat does not know: tell it which EVM rules apply (the fork block is long after Cancun).
  chainDescriptors: { 42220: { name: "Celo", chainType: "op", hardforkHistory: { granite: { blockNumber: 0 } } } },
  networks: {
    celoFork: { type: "edr-simulated", chainType: "op", forking: { url: process.env.CELO_RPC_URL ?? "https://forno.celo.org" } },
  },
  paths: { sources: "./contracts", tests: { nodejs: "./test/contracts" } },
});
