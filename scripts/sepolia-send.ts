// Move free test CELO between our own Celo Sepolia wallets (e.g. desk -> Altana owner when the relay fees run out).
// Usage: npm run sepolia:send -- --from AGENT|TEST_OWNER --to 0x... --amount 0.13
// Refuses any chain but Celo Sepolia, and refuses to send FROM the Altana owner: a plain transaction from a provisioned owner breaks
// every relayed call (docs/incidents/2026-12-06-altana-owner-nonce-pinned-by-provisioning.md).
import "../src/kit/config.js";
import { createPublicClient, createWalletClient, getAddress, http, parseEther, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celoSepolia } from "viem/chains";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const from = arg("--from"), to = arg("--to"), amount = arg("--amount");
if (!from || !to || !amount || !["AGENT", "TEST_OWNER"].includes(from)) { console.log("usage: --from AGENT|TEST_OWNER --to 0x... --amount <CELO>"); process.exit(2); }
const raw = process.env[`${from}_PRIVATE_KEY`];
if (!raw) { console.log(`${from}_PRIVATE_KEY missing in .env`); process.exit(2); }
const acct = privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as Hex);
const ownerRaw = process.env.SEPOLIA_OWNER_PRIVATE_KEY;
if (ownerRaw && getAddress(privateKeyToAccount((ownerRaw.startsWith("0x") ? ownerRaw : `0x${ownerRaw}`) as Hex).address) === getAddress(acct.address)) {
  console.log("refusing: that key is the Altana owner, which must only send relayed calls"); process.exit(2);
}
const rpc = process.env.SEPOLIA_RPC_URL ?? "https://forno.celo-sepolia.celo-testnet.org";
const pub = createPublicClient({ chain: celoSepolia, transport: http(rpc) });
if ((await pub.getChainId()) !== 11142220) { console.log("the RPC is not Celo Sepolia (chain 11142220): refusing"); process.exit(2); }
const wallet = createWalletClient({ account: acct, chain: celoSepolia, transport: http(rpc) });
const hash = await wallet.sendTransaction({ to: getAddress(to), value: parseEther(amount) });
const rc = await pub.waitForTransactionReceipt({ hash });
console.log(`${from} ${acct.address} -> ${getAddress(to)}: ${amount} test CELO, tx ${hash}, status ${rc.status}, block ${rc.blockNumber}`);
process.exit(rc.status === "success" ? 0 : 1);
