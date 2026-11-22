// Compiled contract artifacts (written by `npm run contracts:build`; the folder is git-ignored).
import { existsSync, readFileSync } from "node:fs";
import type { Abi, Hex } from "viem";

export function loadArtifact(sol: string, name: string): { abi: Abi; bytecode: Hex; deployedBytecode: Hex } {
  const f = `artifacts/contracts/${sol}/${name}.json`;
  if (!existsSync(f)) throw new Error(`${f} not found: run \`npm run contracts:build\` first`);
  const a = JSON.parse(readFileSync(f, "utf8"));
  return { abi: a.abi, bytecode: a.bytecode as Hex, deployedBytecode: a.deployedBytecode as Hex };
}
