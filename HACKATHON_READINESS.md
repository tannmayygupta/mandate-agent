# Hackathon readiness

Honest position on 2026-12-06, about 17 hours before the deadline (Mon 7 Dec, 09:00 GMT): the repo is strong, the evidence is absent. Per-component status: `IMPLEMENTATION_STATUS.md`. Product story: `docs/PRODUCT.md`. Mainnet steps: `MAINNET_READINESS.md`.

## Tracks we enter
| Track | Entering | Why | Gate status |
|---|---|---|---|
| Stablecoin Corridors (Textile FX) | yes | the conversion into each person's own stablecoin is the product | **not met**: no tagged mainnet conversion, no payout to an outside recipient, no ERC-8004 id |
| Altana Smart Agentic Wallets | yes | the owner keeps custody; the agent holds a limited session key | **not met**: nothing has run on Altana mainnet; no session demo; no revoke demo |
| Self Agent ID | add-on only if time allows | built and tested offline; needs a person's passport scan | not met |
| Agent Vault | **no** (decided) | fakes only; not on the money path; claiming it would be unsupported | not entered |

Rule from the event: a project that misses a track's requirement is not scored in that track. At this moment none of the four requirements for either primary track is met.

## Criteria (25% each for Corridors and Altana) against the evidence
| Criterion | Today | What changes it |
|---|---|---|
| Quality of execution | repo, tests, verifier, docs: strong; works on mainnet: **no** | one real run recorded with `npm run verify` passing |
| Clear value proposition | strong and checkable: a cap plus a contract allowlist can still pay any address; the router pins recipients | already in `README.md` and `docs/PRODUCT.md` |
| Initial traction with tagged onchain activity | **zero** | tagged transactions on mainnet; an independent recipient; repeat use |
| A named user and a real job done | **zero** | a named person who agrees, and a real payout measured on a recorded run |

## Differentiation, stated defensibly
* Real and checkable: recipient pinning enforced by a contract with no admin; unknown outcomes parked rather than guessed; evidence a stranger can re-verify from the chain; a mutation-tested router (16 of 16 injected bugs caught) and a differential fuzz.
* Not claimed: first, only or novel as a category. By our own reading of the gallery on 3 December, about half of 63 entries were payroll or payout agents, and several say "the agent can only pay what you set". A judge will compare; our edge is rigor and the pinned-recipient design, and only a real run turns that into proof.
* Competitor claims are not made in this repo because they are not verified here.

## Demo script (what to show, and what runs today)
| Step | Shown | Runs today |
|---|---|---|
| 1 | the problem in one sentence and the architecture diagram (`docs/PRODUCT.md`) | yes |
| 2 | `/refusals`: five refusals, each naming its layer | yes (simulation) |
| 3 | a payroll plan checked against the live policy, then approved | yes (simulation) |
| 4 | the run: release, tagged swap, return, pay | simulation and a mainnet fork with a stand-in swap; **real run not done** |
| 5 | `npm run verify` re-checking the run from the chain | tamper-tested; **no real run exists** |
| 6 | the owner revokes; the next run is refused | built; **not run on Altana** |

Every simulated page says it is simulated. Do not present the simulation as a mainnet result.

## Submission checklist
| Item | State |
|---|---|
| Public GitHub repo, resolves | done (`tannmayygupta/mandate-agent`, HTTP 200) |
| Project registered on Loops | **NO.** `npx loopshouse project get --event agents-open-for-business` on 2026-12-06 returned `exists: false`, `project: null` (only the attribution tag and the agent wallet are enrolled). That also explains why no AskBots review issue ever appeared on the repo |
| Attribution tag in every counted transaction | tag set and valid; no counted transaction yet |
| ERC-8004 registration | mainnet: not done (needs gas); Celo Sepolia: agent 1246 (testnet, does not count) |
| Real mainnet run, with hashes in `docs/CLAIMS.md` | not done |
| Named user in `docs/users.md` | not done |
| Public URL | not deployed: `/testnet` is built and served locally and `docs/DEPLOY.md` has the exact steps, but a host account is the owner's to create |
| `loops evaluate` on the final code | run for Corridors on commit `22cd650`: it prints a review prompt and does not score; no change since matters for the verdict |
| Numbers consistent | `npm run check:numbers` passes (150 app, 69 contract) |
| Follow @Celo and @CeloDevs on X | the owner |

## Loops submission fields (read from `loops project fields`, 2026-12-06)
Creating the project publishes under the owner's account, so it has not been created. These are the fields the event requires and where we stand:
| Field | Required | Have it |
|---|---|---|
| Project name | yes | "Mandate" |
| Tagline | yes | draft: "Payroll an AI can run but cannot misdirect." |
| Description | yes | draft below |
| Repository URL | yes | `https://github.com/tannmayygupta/mandate-agent` (resolves) |
| Agent wallet | yes | `0x8b5751D15b4e67334DFb74a818723bC4e4b05a3E` (already enrolled with the tag) |
| Attribution tag | yes | `celo_3117013300e2` |
| Logo | yes | **missing** |
| Walkthrough video URL | yes | **missing** |
| At least one screenshot | yes | **missing** (a screenshot of `/testnet` or `/refusals` is honest and available) |
| Demo URL | yes | **missing**: needs a deployed host (`docs/DEPLOY.md`) |
| Team contacts, X handles, "follow @Celo and @CeloDevs" | yes | **owner** |
| Payout wallet on Celo | yes | **owner** (prizes are paid there) |
| **ERC-8004 agent ID** | yes, "required in every track" | **missing on mainnet**: agent 1246 is on Celo Sepolia, and the rules say Celo mainnet only. Needs a mainnet registration (gas) |
| Named user | yes | **missing** |
| Altana and Corridors track details | optional text | the Altana track asks for the session limits and a revoke hash: the Sepolia revoke exists but is testnet; the Corridors track asks for sample Textile conversion hashes: none exist |

Treat the missing required fields as blockers: an entry that cannot complete these will not be scored. The two that need money or a person are the mainnet ERC-8004 id and the named user.

## Submission draft (text to use only once the facts hold)
> **Mandate** lets an AI agent run a payroll in local stablecoins from a wallet the owner keeps custody of. A contract with no admin, not the agent, decides who can be paid, how much per payout and per UTC day and until when; the owner stops it with one transaction. Built on Altana session keys, Textile FX and ERC-8004 on Celo. Status: built and tested offline (150 app and 69 contract tests, 16 of 16 injected contract bugs caught) and run with test funds on Celo Sepolia (session grant, relayed payouts, refusals, revoke, ERC-8004 agent 1246; `TESTNET_EVIDENCE.md`); [state here exactly what has run on mainnet, with transaction hashes, or say that nothing has].

Replace the bracket with facts only. If nothing has run on mainnet, say so in that sentence.

## Priorities for the remaining hours
1. Funds and a recipient address (the owner): about 25 CELO and 5 USDT; one outside recipient, named with consent.
2. Sepolia run: done 2026-12-06 (relay, router, refusals, revoke, identity). Open there: the BRL payout, the session spend-cap measurement (needs about 2 more test CELO), x402 settlement (needs the facilitator key).
3. One small mainnet run, `npm run verify`, `docs/CLAIMS.md` and `IMPLEMENTATION_STATUS.md` updated from the evidence.
4. Public URL, Loops project update, submit.

If step 1 does not happen, the honest submission is: complete, tested offline, run on Celo Sepolia with test funds, a dry-run mainnet deploy estimate, nothing run on mainnet.
