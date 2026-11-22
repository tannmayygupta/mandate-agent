// Altana smoke test on Celo Sepolia (free test funds). Answers the three go/no-go questions for the plan:
//   (1) can we create a wallet, grant a LIMITED session (cap + allowlist + expiry) and execute under it?
//   (2) does our ERC-8021 attribution suffix survive Altana's relay (G0 gate)?
//   (3) is an over-limit / non-allowlisted call refused, and does revoke stop the session?
// Usage: npm run altana:smoke        (first run prints the address to fund, then re-run once funded)
import "../src/kit/config.js";
import { createPublicClient, encodeFunctionData, getAddress, http, parseAbi, concat, type Hex } from "viem";
import { celoSepolia } from "viem/chains";
import { toDataSuffix, fromDataSuffix } from "@celo/attribution-tags";
import { CELO_SEPOLIA, CELO_SEPOLIA_FAUCET_URL, createClient, signerFromPrivateKey } from "@altananetwork/sdk";

const key = process.env.TEST_OWNER_PRIVATE_KEY as Hex | undefined;
if (!key) throw new Error("TEST_OWNER_PRIVATE_KEY missing (npm run wallet:new -- --name TEST_OWNER)");
const TAG = process.env.TEST_TAG ?? "celo_smoketest0001"; // any valid code works to test survival of the suffix
const USDC_SEPOLIA = getAddress("0x01C5C0122039549AD1493B8220cABEdD739BC44E");
const erc20 = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]);

const show = (label: string, v: unknown) => console.log(label, JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2)?.slice(0, 900));
const pub = createPublicClient({ chain: celoSepolia, transport: http() });

const client = createClient({ chains: [CELO_SEPOLIA], agentIdentity: false });
const admin = signerFromPrivateKey(key);
const created: any = await client.createWallet({ signer: admin });
const wallet = created.wallet ?? created;
const address = getAddress(wallet.address);
console.log("owner wallet (same address on every chain):", address);

const held: any = await client.balances({ wallet: address }).catch((e: Error) => ({ error: e.message }));
show("balances:", held);
const celoBal = await pub.getBalance({ address });
if (celoBal === 0n) {
  console.log(`\nNOT FUNDED. Claim Celo Sepolia CELO for ${address} at ${CELO_SEPOLIA_FAUCET_URL} then re-run.`);
  process.exit(0);
}

const permissions = {
  calls: [{ to: USDC_SEPOLIA, signature: "transfer(address,uint256)" }], // allowlist: one contract, one method
  spend: [{ limit: 1_000_000n, period: "day" as const, token: USDC_SEPOLIA }], // cap: 1 USDC per day
};
const expiry = Math.floor(Date.now() / 1000) + 3600; // 1 hour
const quote: any = await client.quoteGrantSession({ wallet, signer: admin, permissions, expiry } as any).catch((e: Error) => ({ error: e.message }));
show("grant quote:", quote);

const granted: any = await client.grantSession({ wallet, signer: admin, permissions, expiry } as any);
const session = granted.session ?? granted;
console.log("session granted. tx:", granted.transactionHash ?? granted.status);

// (1)+(2): call inside the allowlist, with our tag appended to the calldata
const data = concat([encodeFunctionData({ abi: erc20, functionName: "transfer", args: [address, 0n] }), toDataSuffix(TAG)]) as Hex;
const res: any = await client.execute({ session, calls: [{ to: USDC_SEPOLIA, data }] } as any);
show("execute result:", { status: res.status, tx: res.transactionHash });
if (res.transactionHash) {
  const tx = await pub.getTransaction({ hash: res.transactionHash }).catch(() => null);
  const decoded = tx ? fromDataSuffix(tx.input) : null;
  console.log("outer tx to:", tx?.to, "| tag survives in outer tx input:", JSON.stringify(decoded?.codes ?? null));
  console.log("(if null: the tag is inside the userOp calldata; check celoscan input/logs and the bundler path before relying on it)");
}

// (3a): non-allowlisted target must be refused
const bad: any = await client.execute({ session, calls: [{ to: getAddress("0x000000000000000000000000000000000000dEaD"), data: "0x" }] } as any).then((r: any) => ({ unexpected: r.status }), (e: Error) => ({ refused: e.message.slice(0, 200) }));
show("non-allowlisted call:", bad);

// (3b): revoke, then the same allowed call must fail
const rev: any = await client.revokeSession({ wallet, signer: admin, session } as any);
console.log("revoked. tx:", rev.transactionHash ?? rev.status);
const after: any = await client.execute({ session, calls: [{ to: USDC_SEPOLIA, data }] } as any).then((r: any) => ({ unexpected: r.status }), (e: Error) => ({ refused: e.message.slice(0, 200) }));
show("call after revoke:", after);
process.exit(0);
