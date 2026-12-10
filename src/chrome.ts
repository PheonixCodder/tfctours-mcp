import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { HOME_DIR, chromeExecutable } from "./platform.js";
import {
  TfcCooldownError,
  assertTfcCircuitClosed,
  detectTfcChallengeBody,
  isTfcCircuitBreakerStatus,
  tripTfcCircuitBreaker,
  waitForTfcPacingSlot,
} from "./site/pacing.js";
import { assertReadOnlyUrl } from "./site/selectors.js";

export const TFC_BASE_URL = "https://groups.tfctours.com";
export const TFC_LOGIN_URL = `${TFC_BASE_URL}/auth/login`;
export const TFC_DASHBOARD_URL = `${TFC_BASE_URL}/dashboard`;

const TFC_HOST_RE = /^https:\/\/groups\.tfctours\.com(\/|$)/i;

export const PROFILE_DIR = join(HOME_DIR, "chrome-profile");
export const CDP_PORT = Number(process.env.TFC_MCP_CDP_PORT ?? 9336);
export const CDP_URL = `http://127.0.0.1:${CDP_PORT}`;

let browser: Browser | null = null;
let pageLockTail: Promise<void> = Promise.resolve();

/**
 * Serializes Playwright Page operations in strict FIFO order (Spec 0001).
 * Prevents concurrent MCP tool calls from colliding on `page.goto()` inside the shared Chrome session.
 */
export async function withBrowserPageLock<T>(
  work: () => Promise<T>,
): Promise<T> {
  const prev = pageLockTail;
  let release!: () => void;
  pageLockTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await work();
  } finally {
    release();
  }
}

export async function isCdpUp(): Promise<boolean> {
  try {
    const res = await fetch(`${CDP_URL}/json/version`, {
      signal: AbortSignal.timeout(1_500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function launchDedicatedChrome(
  initialUrl: string = TFC_LOGIN_URL,
): Promise<void> {
  const chromePath = chromeExecutable();
  mkdirSync(PROFILE_DIR, { recursive: true });
  const child = spawn(
    chromePath,
    [
      `--user-data-dir=${PROFILE_DIR}`,
      `--remote-debugging-port=${CDP_PORT}`,
      "--no-first-run",
      "--no-default-browser-check",
      initialUrl,
    ],
    { detached: true, stdio: "ignore", windowsHide: false },
  );
  child.unref();

  for (let i = 0; i < 40; i++) {
    if (await isCdpUp()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(
    `Dedicated Chrome launched (${PROFILE_DIR}), but CDP port ${CDP_PORT} did not respond within 20s.`,
  );
}

async function ensureCdpHasPageTarget(initialUrl: string): Promise<void> {
  try {
    const res = await fetch(`${CDP_URL}/json/list`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) return;
    const targets = (await res.json()) as { type?: string }[];
    const hasPage = Array.isArray(targets) && targets.some((t) => t.type === "page");
    if (!hasPage) {
      await fetch(`${CDP_URL}/json/new?${encodeURIComponent(initialUrl)}`, {
        method: "PUT",
        signal: AbortSignal.timeout(3_000),
      }).catch(() => undefined);
    }
  } catch {
    // Best-effort preflight
  }
}

export async function getBrowser(initialUrl?: string): Promise<Browser> {
  if (browser?.isConnected()) return browser;
  browser = null;
  if (!(await isCdpUp())) {
    await launchDedicatedChrome(initialUrl);
  }
  await ensureCdpHasPageTarget(initialUrl ?? TFC_DASHBOARD_URL);
  browser = await chromium.connectOverCDP(CDP_URL, { timeout: 12_000 });
  browser.on("disconnected", () => {
    browser = null;
  });
  return browser;
}

export async function getTfcPage(
  targetUrl: string = TFC_DASHBOARD_URL,
): Promise<Page> {
  assertReadOnlyUrl(targetUrl);
  assertTfcCircuitClosed();

  let b = await getBrowser(targetUrl);
  let context = b.contexts()[0];
  if (!context) {
    browser = null;
    b = await getBrowser(targetUrl);
    context = b.contexts()[0];
  }
  if (!context) {
    throw new Error(
      "Dedicated Chrome has no default browser context; reopen with `npm run login`.",
    );
  }
  const existing = context
    .pages()
    .find((p) => !p.isClosed() && TFC_HOST_RE.test(p.url()));
  if (existing) return existing;

  const navigateWithGuards = async (page: Page): Promise<Page> => {
    assertTfcCircuitClosed();
    await waitForTfcPacingSlot();
    const resp = await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    if (resp && isTfcCircuitBreakerStatus(resp.status())) {
      const state = tripTfcCircuitBreaker({
        status: resp.status(),
        reason: `TFC navigation to ${targetUrl} returned HTTP ${resp.status()}`,
      });
      throw new TfcCooldownError({
        status: state.status,
        reason: state.reason,
        cooldownUntilIso: state.cooldownUntilIso,
      });
    }
    const html = await page.content().catch(() => "");
    const challenge = detectTfcChallengeBody(
      html,
      resp?.headers()["content-type"] ?? null,
      resp?.headers()["cf-mitigated"] ?? null,
    );
    if (challenge) {
      const state = tripTfcCircuitBreaker({
        status: "challenge",
        reason: `${challenge} on ${targetUrl}`,
      });
      throw new TfcCooldownError({
        status: state.status,
        reason: state.reason,
        cooldownUntilIso: state.cooldownUntilIso,
      });
    }
    return page;
  };

  const anyOpenTab = context.pages().find((p) => !p.isClosed());
  if (anyOpenTab && anyOpenTab.url() === "about:blank") {
    return navigateWithGuards(anyOpenTab);
  }

  const page = await context.newPage();
  return navigateWithGuards(page);
}
