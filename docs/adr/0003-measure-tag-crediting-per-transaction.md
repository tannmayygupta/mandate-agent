# 0003. Measure tag crediting per transaction; never assume

Status: accepted (2026-11-22), amended 2026-12-01

Untagged transactions are never credited and cannot be fixed later. So the code measures, for every transaction it sends, whether our tag would be credited, and records the result.

Amendment (2026-12-01): the first version read only the tail of the top-level `input` (`LivePort.tailTagged`). The attribution-tags builder guide says relayed (EIP-7702, Altana) transactions are credited through the signed intent, where our tag sits inside each call's data, not at the outer tail. We added `LivePort.credited`, which uses the SDK's own decoder (`verifyTx`, retried once because it also returns `null` on RPC errors) and falls back to the tail check. Whether the indexer credits our relayed calls is still **unconfirmed on a real transaction** (`docs/CLAIMS.md`).

Rejected: **assuming relayed calls are untagged** (the earlier assumption, wrong according to the guide). **Assuming they are credited** (unverified). **Deriving our own tag from the repo or hostname** (the program credits only the assigned code).
