// Boot recovery: what the server may do with funds it finds on the desk after a restart.
// The desk is ONE wallet shared by every mandate, so "send the stray funds back to the owner" is only safe when it is unambiguous:
// no plan anywhere may be in flight (its money is on the desk legitimately), and exactly one owner may be the recipient.
import type { Mandate, Plan } from "../kit/store.js";

/** plan states in which money may be on the desk, or is about to be */
const IN_FLIGHT = new Set<Plan["state"]>(["executing", "approved", "attention"]);

export type SweepDecision = { sweep: true; mandate: Mandate } | { sweep: false; reason: string };

export function sweepDecision(mandates: Mandate[], plans: Plan[]): SweepDecision {
  const open = plans.filter((p) => IN_FLIGHT.has(p.state));
  if (open.length) return { sweep: false, reason: `${open.length} plan(s) are in flight or need attention (${open.map((p) => p.id).join(", ")}): their funds on the desk are theirs, nothing is swept` };
  const active = mandates.filter((m) => m.status === "active" && m.sessionSerialized);
  if (active.length === 0) return { sweep: false, reason: "no active mandate to return funds to" };
  if (active.length > 1) return { sweep: false, reason: `the desk is shared by ${active.length} active mandates: stray funds cannot be attributed to one owner, so they are left for a manual sweep` };
  return { sweep: true, mandate: active[0] };
}
