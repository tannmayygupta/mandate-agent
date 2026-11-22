import type { Address, Hex } from "viem";
import { loadArtifact } from "./artifacts.js";

// structural types: viem's chain-specific clients (Celo has custom block formatters) do not unify with the generic PublicClient
interface PubLike { waitForTransactionReceipt(args: { hash: Hex }): Promise<{ status: string; contractAddress?: Address | null }> }
interface WalletLike { account?: unknown; chain?: unknown; deployContract(args: never): Promise<Hex> }

/** Deploy a compiled contract with a viem wallet client and wait for the receipt. */
export async function deployArtifact(pub: PubLike, wallet: WalletLike, sol: string, name: string, args: unknown[] = []): Promise<{ address: Address; hash: Hex }> {
  const art = loadArtifact(sol, name);
  const hash = await wallet.deployContract({ abi: art.abi, bytecode: art.bytecode, args, account: wallet.account, chain: wallet.chain } as never);
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success" || !rc.contractAddress) throw new Error(`deploying ${name} failed (${hash})`);
  return { address: rc.contractAddress, hash };
}
