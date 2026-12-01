// OPTIONAL INTAKE: the agent reads the owner's "approved hours" page by signing in THROUGH Agent Vault, so the agent never sees the password.
// What it returns is untrusted text: it goes through the same planner as typed payroll, becomes a PROPOSAL, and the owner still approves.
// It is not on the money path. Written against the documented @agentvault/playwright surface (tokensForUrl, token fills, one browser session);
// the real package is not on npm (a tarball from app.agentvault.io) and is NOT installed here, so it is injected: tests use fakes.
export type IntakeErrorCode = "no_login" | "login_blocked" | "unavailable" | "empty" | "too_large";
export class IntakeError extends Error { constructor(public code: IntakeErrorCode, message: string) { super(message); } }

export interface IntakeSource {
  id: string;
  label: string;
  /** the sign-in or landing page of the owner's tracker (https only) */
  url: string;
  /** CSS selector of the element that holds the approved lines, one "Name, amount" per line */
  selector: string;
}
export interface IntakePort {
  readonly kind: "agentvault" | "sim";
  fetchApproved(src: IntakeSource): Promise<{ text: string; lines: number }>;
}

// the minimal shapes we use of the documented SDK and of a Playwright page
export interface AvLogin { tokens: { username?: string; email?: string; password: string; totp?: string }; hasTotp?: boolean }
export interface AvSdk { tokensForUrl(url: string): Promise<{ logins: AvLogin[]; relatedLogins?: AvLogin[] }> }
export interface AvPage {
  goto(url: string): Promise<unknown>;
  fill(selector: string, value: string): Promise<void>;
  press(selector: string, key: string): Promise<void>;
  waitForSelector(selector: string, o?: { timeout?: number }): Promise<unknown>;
  innerText(selector: string): Promise<string>;
}
export interface AvBrowser { newPage(): Promise<AvPage>; close(): Promise<void> }
export interface AvDeps { sdk: AvSdk; launch(): Promise<AvBrowser>; selectors?: { id: string; password: string } }

const DEFAULT_SELECTORS = { id: 'input[type="email"], input[name="email"], input[name="username"], #username', password: 'input[type="password"]' };
const MAX_CHARS = 20_000;

export function agentVaultIntake(deps: AvDeps): IntakePort {
  const sel = deps.selectors ?? DEFAULT_SELECTORS;
  return {
    kind: "agentvault",
    async fetchApproved(src) {
      if (!/^https:\/\//.test(src.url)) throw new IntakeError("unavailable", "the tracker URL must be https (Agent Vault refuses plain http)");
      let logins: AvLogin[];
      try { ({ logins } = await deps.sdk.tokensForUrl(src.url)); }
      catch (e) { throw new IntakeError("unavailable", `Agent Vault could not be reached: ${(e as Error).message.split("\n")[0].slice(0, 120)}`); }
      const login = logins[0];
      if (!login) throw new IntakeError("no_login", `no login stored in Agent Vault for ${new URL(src.url).host}: the owner adds it in the Agent Vault dashboard`);
      const browser = await deps.launch();
      try {
        const page = await browser.newPage();
        await page.goto(src.url);
        // email-first sign-in: identifier token, Enter, wait for the password field, password token, Enter. Only TOKENS are typed.
        await page.fill(sel.id, login.tokens.email ?? login.tokens.username ?? "");
        await page.press(sel.id, "Enter");
        await page.waitForSelector(sel.password, { timeout: 15_000 });
        await page.fill(sel.password, login.tokens.password);
        await page.press(sel.password, "Enter");
        await page.waitForSelector(src.selector, { timeout: 20_000 });
        const text = (await page.innerText(src.selector)).trim();
        if (!text) throw new IntakeError("empty", "the approved-hours element was empty");
        if (text.length > MAX_CHARS) throw new IntakeError("too_large", `the page returned ${text.length} characters (limit ${MAX_CHARS})`);
        return { text, lines: text.split(/\r?\n/).filter((l) => l.trim()).length };
      } catch (e) {
        if (e instanceof IntakeError) throw e;
        const m = (e as Error).message;
        if (/login_blocked/i.test(m)) throw new IntakeError("login_blocked", "Agent Vault refused to fill that login on this site (it only fills on the website it was saved for)");
        throw new IntakeError("unavailable", `sign-in or read failed: ${m.split("\n")[0].slice(0, 140)}`);
      } finally { await browser.close().catch(() => undefined); }
    },
  };
}

/** SIMULATION ONLY: a canned approved-hours table. */
export function simIntake(text = "Ada,120\nBudi,80"): IntakePort {
  return { kind: "sim", async fetchApproved() { return { text, lines: text.split("\n").length }; } };
}
