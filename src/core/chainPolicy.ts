// Reads the owner's live policy out of the PayoutRouter into the PolicyModel (used for pre-checks and by /proof).
import { getAddress, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { routerAbi } from "./routerAbi.js";
import { dayOf, newPolicy, type PolicyModel } from "./policy.js";
import type { PolicyQuery } from "./ports.js";

type Reader = Pick<PublicClient, "readContract">;

export async function readPolicySnapshot(client: Reader, router: Address, owner: Address, q: PolicyQuery, nowSec: number): Promise<PolicyModel> {
  const read = <T>(functionName: string, args: unknown[]) => client.readContract({ address: router, abi: routerAbi, functionName, args } as never) as Promise<T>;
  const day = BigInt(dayOf(nowSec));
  const p = newPolicy();
  const [desk, expiresAt, paused] = await read<readonly [Address, bigint, boolean]>("policy", [owner]);
  p.desk = desk === zeroAddress ? null : getAddress(desk);
  p.expiresAt = Number(expiresAt);
  p.paused = paused;

  await Promise.all([
    ...q.payees.map(async (a) => { if (await read<boolean>("isPayee", [owner, a])) p.payees.add(getAddress(a)); }),
    ...q.refs.map(async (r: Hex) => { if (await read<boolean>("refUsed", [owner, r])) p.refs.add(r); }),
    ...q.tokens.map(async (t) => {
      const token = getAddress(t);
      const [pl, rl, ps, rs] = await Promise.all([
        read<readonly [bigint, bigint]>("payLimit", [owner, token]),
        read<readonly [bigint, bigint]>("releaseLimit", [owner, token]),
        read<bigint>("paySpent", [owner, token, day]),
        read<bigint>("releaseSpent", [owner, token, day]),
      ]);
      if (pl[1] > 0n) p.payLimit.set(token, { perTxMax: pl[0], dailyMax: pl[1] });
      if (rl[1] > 0n) p.releaseLimit.set(token, { perTxMax: rl[0], dailyMax: rl[1] });
      if (ps > 0n) p.paySpent.set(`${token}|${Number(day)}`, ps);
      if (rs > 0n) p.releaseSpent.set(`${token}|${Number(day)}`, rs);
    }),
  ]);
  return p;
}
