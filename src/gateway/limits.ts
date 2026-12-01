// A limit per PERSON, not per wallet: every agent that belongs to the same human (same nullifier) draws from one allowance.
export interface PersonUsage { day: number; proposals: number; usd6: string }
export interface PersonLimits { maxProposalsPerDay: number; maxUsd6PerDay: bigint }

export class PersonLimiter {
  constructor(private store: Record<string, PersonUsage>, public limits: PersonLimits) {}

  private get(person: string, day: number): PersonUsage {
    const u = this.store[person];
    return u && u.day === day ? u : { day, proposals: 0, usd6: "0" };
  }

  /** would this proposal fit in the person's allowance today? Nothing is recorded. */
  check(person: string, usd6: bigint, day: number): { ok: true; remainingProposals: number; remainingUsd6: bigint } | { ok: false; reason: string } {
    const u = this.get(person, day);
    if (u.proposals + 1 > this.limits.maxProposalsPerDay) return { ok: false, reason: `this person has used ${u.proposals} of ${this.limits.maxProposalsPerDay} proposals today, counted across all of their agents` };
    const after = BigInt(u.usd6) + usd6;
    if (after > this.limits.maxUsd6PerDay) return { ok: false, reason: `this person would reach $${Number(after) / 1e6} of the $${Number(this.limits.maxUsd6PerDay) / 1e6} daily allowance, counted across all of their agents` };
    return { ok: true, remainingProposals: this.limits.maxProposalsPerDay - u.proposals - 1, remainingUsd6: this.limits.maxUsd6PerDay - after };
  }

  record(person: string, usd6: bigint, day: number): void {
    const u = this.get(person, day);
    this.store[person] = { day, proposals: u.proposals + 1, usd6: (BigInt(u.usd6) + usd6).toString() };
  }

  remaining(person: string, day: number) {
    const u = this.get(person, day);
    return { proposals: Math.max(0, this.limits.maxProposalsPerDay - u.proposals), usd6: (this.limits.maxUsd6PerDay > BigInt(u.usd6) ? this.limits.maxUsd6PerDay - BigInt(u.usd6) : 0n) };
  }
}
