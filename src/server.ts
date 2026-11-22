// Entry point. SIM=1 runs the whole product on an in-memory chain (clearly labelled everywhere); otherwise it is live on Celo
// (NETWORK=celo|celo-sepolia) with the owner's funds touched only through the Altana session key.
import { serve } from "@hono/node-server";
import { getAddress, type Address } from "viem";
import { createApp, hashToken, type AppDeps } from "./app.js";
import { ENV, agentKey } from "./kit/config.js";
import { db, saveNow, type Mandate } from "./kit/store.js";
import { executePlan, sweepDesk } from "./core/engine.js";
import type { Port } from "./core/ports.js";
import { SimPort } from "./core/simPort.js";
import { deriveConfig } from "./core/setup.js";

const SIM = process.env.SIM === "1";
let deps: AppDeps;

if (SIM) {
  // ---- simulation: a demo guild with $10,000 in the owner's (simulated) wallet ----
  const owner = getAddress("0x00000000000000000000000000000000000d0001"), desk = getAddress("0x00000000000000000000000000000000000d0002"), router = getAddress("0x00000000000000000000000000000000000d0003");
  const port = new SimPort({ owner, desk, router });
  port.clock = Math.floor(Date.now() / 1000);
  const id = "demo-guild";
  const mandate: Mandate = db.mandates[id] ?? {
    id, createdAt: Date.now(), ownerWallet: owner, label: "Demo Guild (simulation)", status: "active", tokenHash: hashToken("demo-owner-token"),
    payees: [
      { id: "ada", label: "Ada", address: getAddress("0x00000000000000000000000000000000000a0001"), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "chidi", label: "Chidi", address: getAddress("0x00000000000000000000000000000000000a0002"), currency: "NGN", maxPerPayoutUsd: 300 },
      { id: "budi", label: "Budi", address: getAddress("0x00000000000000000000000000000000000a0003"), currency: "IDR", maxPerPayoutUsd: 300 },
      { id: "rina", label: "Rina", address: getAddress("0x00000000000000000000000000000000000a0004"), currency: "BRL", maxPerPayoutUsd: 300 },
    ],
    dailyCapUsd: 1000, perReleaseMaxUsd: 500, expiresAt: port.clock + 30 * 86_400,
  };
  mandate.expiresAt = Math.max(mandate.expiresAt, port.clock + 30 * 86_400);
  db.mandates[id] = mandate; saveNow();
  port.applyConfig(deriveConfig(mandate, desk, port.tokens, { NGN: 1500, IDR: 16000, BRL: 5.6, ARS: 1650, COP: 3230 }));
  port.credit(port.usdt, owner, 10_000_000_000n);
  // sim time follows the wall clock so daily caps behave like the real thing
  setInterval(() => { port.clock = Math.floor(Date.now() / 1000); }, 5_000).unref();
  deps = { mode: "sim", network: "simulation", portFor: () => port };
  console.log("SIMULATION mode: demo owner token is 'demo-owner-token'");
} else {
  // ---- live ----
  const { loadNetwork } = await import("./live/network.js");
  const { newClient, restoreSession } = await import("./live/altana.js");
  const { LivePort, mainnetDesk, testnetDesk } = await import("./live/livePort.js");
  const net = loadNetwork();
  if (net.countsForHackathon && !ENV.attribution) throw new Error("ATTRIBUTION_CODE is required on mainnet: every counted transaction must carry the tag");
  const sessionKey = process.env.SESSION_PRIVATE_KEY as `0x${string}` | undefined;
  if (!sessionKey) throw new Error("SESSION_PRIVATE_KEY missing (npm run wallet:new -- --name SESSION)");
  const desk = net.name === "celo" ? await mainnetDesk() : testnetDesk(net, agentKey(), net.tokens);
  const client = newClient(net);
  const ports = new Map<string, Port>();
  const portFor = (m: Mandate): Port => {
    let p = ports.get(m.id);
    if (!p) {
      if (!m.sessionSerialized) throw new Error(`mandate ${m.id} has no session grant`);
      p = new LivePort({ net, client, session: restoreSession(m.sessionSerialized, sessionKey), ownerWallet: getAddress(m.ownerWallet) as Address, desk, tag: ENV.attribution || undefined, feeToken: net.name === "celo" ? net.tokens.usdt : undefined });
      ports.set(m.id, p);
    }
    return p;
  };
  const identity = await import("./kit/identity.js");
  deps = { mode: "live", network: net.name, portFor, explorer: net.explorer, tag: net.countsForHackathon ? ENV.attribution : undefined, registration: () => identity.registrationFile(db.agentId), adminToken: process.env.ADMIN_TOKEN };

  // crash recovery: finish anything that was in flight, then return stray funds from the desk to the owners
  void (async () => {
    for (const m of Object.values(db.mandates)) {
      if (m.status !== "active" || !m.sessionSerialized) continue;
      for (const p of Object.values(db.plans).filter((x) => x.mandateId === m.id && (x.state === "executing" || x.state === "approved"))) {
        console.log(`[recovery] resuming ${p.id} (${p.state})`);
        await executePlan(portFor(m), m, p.id).catch((e) => console.error("[recovery]", e));
      }
      const open = Object.values(db.plans).some((x) => x.mandateId === m.id && x.state === "attention");
      if (!open) { const swept = await sweepDesk(portFor(m), [net.tokens.usdt, ...Object.values(net.tokens.local).filter((a): a is Address => !!a)], { [getAddress(net.tokens.usdt)]: 0n }).catch(() => []); if (swept.length) console.log("[recovery] returned stray desk funds:", swept); }
    }
  })();
}

const app = createApp(deps);
serve({ fetch: app.fetch, port: ENV.port }, (i) => console.log(`mandate listening on :${i.port} (${deps.mode}${deps.mode === "live" ? ` · ${deps.network}` : ""})`));
