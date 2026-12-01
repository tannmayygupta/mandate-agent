# 0002. The desk converts directly; the owner's wallet is touched only through the router

Status: accepted (2026-11-22)

Per currency the flow is: the owner's wallet releases USDT to the desk (router call by the session key), the desk makes a direct, top-level Textile swap carrying our ERC-8021 tag at the tail, the desk returns the converted tokens to the owner, and the owner's wallet pays the payees (router `payBatch`).

Why: the hackathon requires a tagged Textile conversion used in the flow, and the indexer reads the tag at the tail of a top-level transaction. The Altana relay is an Orchestrator whose tag handling we did not control or know at the time. A direct desk transaction is a form we can verify ourselves. The owner keeps custody except for funds in flight.

Rejected: **swapping from the owner's Altana wallet through the relay** (tag position and Textile taker behaviour unknown). **A desk that holds funds between runs** (larger blast radius). **Paying payees from the desk** (it would remove the router's recipient check from the last hop).

Cost: two extra hops per currency and a short window where the desk holds the owner's funds, capped by the release limit.
