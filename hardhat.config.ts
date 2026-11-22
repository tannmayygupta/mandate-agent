import { defineConfig } from "hardhat/config";
import hardhatToolboxViem from "@nomicfoundation/hardhat-toolbox-viem";

// Contracts are compiled and tested locally (in-process EVM). Deployment to Celo is done by scripts/deploy-router.ts.
export default defineConfig({
  plugins: [hardhatToolboxViem],
  solidity: {
    version: "0.8.28",
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "shanghai" },
  },
  paths: { sources: "./contracts", tests: { nodejs: "./test/contracts" } },
});
