# What we learned from two strong entries

Internal note, written 2026-12-07 before submission. It records **presentation and evidence techniques only**. No code, wording, names, screenshots, addresses or transactions from either project are used in Mandate, and none of their claims are repeated as ours.

## How this was checked
- **AgentBounty** (`Jayesh1512/celo-lego`, public): read its README and its submission, judge-path and real-usage pages (its own files, not ours). Two of its mainnet claims were spot-checked against the chain: the settle transaction it cites succeeded, the factory address holds contract code, and the attribution tag is present in the factory deploy's input. The other transactions it lists were **not** individually checked.
- **BD Crew**: not a public repository, so only its README and its submission-fields page were read, to learn how the entry is organised. Three of its cited mainnet transactions were checked on chain and succeeded. Nothing from it is quoted or recorded here beyond the techniques below.
- Neither project's source code was reviewed, so no judgement of code quality is made.

## Techniques worth adopting

| Technique | Seen in | What Mandate does with it |
|---|---|---|
| One sentence that states the problem and the guarantee before any mechanism | AgentBounty's first paragraph | README now opens with the problem, the mechanism and one promise, before the integration list |
| Product first, infrastructure second | AgentBounty's README order | the three guarantees lead; Altana, Textile, x402 and Self appear only as how each guarantee is met |
| A judge path that says "three things decide whether this is real", each with a check | AgentBounty `JUDGE.md` | `docs/JUDGE.md`: three claims, each with transactions and a command |
| A transaction-by-transaction evidence table with full hashes and explorer links | both | `docs/EVIDENCE_LEDGER.md`, generated from the evidence files and live receipts, never typed |
| Failure shown, not hidden (jobs that failed on score are listed beside the passes; an Altana relay refusal is disclosed) | AgentBounty `REAL-USAGE.md` | the unpaid BRL currency is a first-class result in the README, the judge guide and the verifier |
| A separate document mapping every form field, with "ask the owner" markers | both | `docs/SUBMISSION.md` with `[OWNER INPUT REQUIRED]` |
| A per-track table that distinguishes "met", "blocked" and "not built" | AgentBounty `SUBMISSION.md` | the track alignment table separates implementation, offline, testnet and mainnet |
| Agents with clear single responsibilities and a ledger a reader can trace row by row | BD Crew | Mandate's roles are already separate (agent session key, desk wallet, router, verifier); the ledger lists each transaction's role |
| Exact scoping of what a tag or a settlement does and does not carry | BD Crew | the README states that the tag sits inside relayed input and is not confirmed as credited |
| A reproducible command that re-reads the evidence from the public chain | both | `npm run verify` and `npm run evidence:ledger` |

## What not to do
- **Do not copy their evidence.** Another project's addresses, ids or hashes are not ours and would fail any check against our own wallet.
- **Do not rebuild on their framework.** AgentBounty's module system is not what makes it competitive; its mainnet record and its judge experience are.
- **Do not relabel testnet as mainnet** to close the gap. The event's own gates are mainnet-based (a project on Celo mainnet, an ERC-8004 id, tagged activity, a named user).

## Where Mandate stands against them (honest)

| Dimension | Strongest competitor | Mandate |
|---|---|---|
| Mainnet evidence | a deployed system with settled jobs, a tagged factory deploy and an ERC-8004 id; one also shows an Altana grant and revoke on mainnet | none: NOT RUN, pending funding |
| Public demo, video, screenshots | present | none yet (owner inputs) |
| Independent verification | evidence scripts and per-row checks | stronger: a verifier that recomputes receipts, code, finality, transfers and allowlist history, with forgery tests |
| Testing discipline | contract and conformance tests | 156 app tests, 69 contract tests, 16 of 16 injected bugs caught, and scripts that fail the build when a quoted number or cited hash is wrong |
| Refusal evidence | assertions in tests | six refusals recorded on a real network, each naming the layer, plus the refusal after a revoke |
| Failure honesty | discloses relay gaps | declares an unpaid currency and verifies the declaration |
| Named user and traction | in-house volume, disclosed | none |

The defensible identity is therefore not "more integrations". It is a payment agent that can prove what it was authorised to do, what it refused to do, and what it did not manage to pay. The mainnet and traction gaps are real and are not closed by documentation.
