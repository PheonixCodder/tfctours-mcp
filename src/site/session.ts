import type { Page } from "playwright-core";
import {
  credentialsFilePath,
  hasAutoLoginCredentials,
  loadAutoLoginCredentials,
} from "../auth-vault.js";
import {
  CDP_PORT,
  TFC_BASE_URL,
  TFC_DASHBOARD_URL,
  TFC_LOGIN_URL,
  getTfcPage,
  withBrowserPageLock,
} from "../chrome.js";
import { logger } from "../logger.js";
import { formatPktTimestamp } from "../platform.js";
import { TFC_SELECTORS } from "./selectors.js";

export interface TfcSessionState {
  url: string;
  signedIn: boolean;
  onDashboard: boolean;
  agencyName: string | null;
  balanceText: string | null;
  balancePkr: number | null;
  portalPsfMarginPkr: number | null;
  bookingCounts: {
    confirmed: number;
    hold: number;
    cancelled: number;
    total: number;
  } | null;
  hasAutoLoginVault: boolean;
  autoLoginAttempted: boolean;
  cdpPort: number;
  checkedAtPkt: string;
  hint?: string;
}

const LOGIN_URL_RE = /\/auth\/(login|register)(\b|\/|\?|$)/i;

function isPublicRootUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.pathname === "/" || u.pathname === "";
  } catch {
    return false;
  }
}

async function isSignedOut(page: Page): Promise<boolean> {
  await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => undefined);
  const url = page.url();
  if (LOGIN_URL_RE.test(url) || isPublicRootUrl(url)) return true;
  const hasLoginLink = await page
    .locator('a[href*="/auth/login"]')
    .first()
    .isVisible()
    .catch(() => false);
  return hasLoginLink;
}

function parseBalancePkr(balanceText: string | null): number | null {
  if (!balanceText) return null;
  const m = balanceText.match(/([\d,]+(?:\.\d+)?)\s*PKR/i);
  if (!m?.[1]) return null;
  const num = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(num) ? num : null;
}

async function attemptSingleAutoLogin(page: Page): Promise<{
  attempted: boolean;
  succeeded: boolean;
  reason?: string;
}> {
  const creds = loadAutoLoginCredentials();
  if (!creds) {
    return { attempted: false, succeeded: false, reason: "no_vault" };
  }

  const challengeVisible = await page
    .locator(TFC_SELECTORS.login.captchaOr2fa)
    .first()
    .isVisible()
    .catch(() => false);
  if (challengeVisible) {
    logger.warn("Auto-login aborted: CAPTCHA or 2FA challenge detected");
    return {
      attempted: true,
      succeeded: false,
      reason: "CAPTCHA or 2FA challenge detected; sign in manually via `npm run login`.",
    };
  }

  const emailField = page.locator(TFC_SELECTORS.login.emailInput).first();
  const passField = page.locator(TFC_SELECTORS.login.passwordInput).first();
  const submitBtn = page.locator(TFC_SELECTORS.login.submitButton).first();

  const ready =
    (await emailField.isVisible().catch(() => false)) &&
    (await passField.isVisible().catch(() => false)) &&
    (await submitBtn.isVisible().catch(() => false));

  if (!ready) {
    return {
      attempted: true,
      succeeded: false,
      reason: "Login form fields were not visible; sign in manually via `npm run login`.",
    };
  }

  logger.info("Attempting single-shot auto-login from external ~/.tfctours-mcp/.env vault");
  await emailField.fill(creds.email);
  await passField.fill(creds.password);

  const remember = page.locator(TFC_SELECTORS.login.rememberCheckbox).first();
  if ((await remember.isVisible().catch(() => false)) && !(await remember.isChecked().catch(() => false))) {
    await remember.check().catch(() => undefined);
  }

  await submitBtn.click();
  await page
    .waitForURL(
      (u) => !LOGIN_URL_RE.test(u.pathname) && u.pathname !== "/" && u.pathname !== "",
      { timeout: 15_000 },
    )
    .catch(() => undefined);
  await page.waitForTimeout(1_500);

  if (await isSignedOut(page)) {
    logger.warn("Auto-login did not leave login/public page; aborting without retry", {
      url: page.url(),
    });
    return {
      attempted: true,
      succeeded: false,
      reason:
        "Auto-login did not complete (check credentials in ~/.tfctours-mcp/.env or sign in manually via `npm run login`).",
    };
  }

  return { attempted: true, succeeded: true };
}

export async function ensureAuthenticated(page: Page): Promise<{
  signedIn: boolean;
  autoLoginAttempted: boolean;
  hint?: string;
}> {
  if (!(await isSignedOut(page))) {
    return { signedIn: true, autoLoginAttempted: false };
  }

  if (!LOGIN_URL_RE.test(page.url())) {
    await page.goto(TFC_LOGIN_URL, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    await page.waitForTimeout(1_000);
  }

  const attempt = await attemptSingleAutoLogin(page);
  if (attempt.succeeded) {
    return { signedIn: true, autoLoginAttempted: true };
  }

  return {
    signedIn: false,
    autoLoginAttempted: attempt.attempted,
    hint:
      attempt.reason ??
      `Not signed in. Run \`npm run login\` to sign in manually on ${TFC_LOGIN_URL}, or add TFC_EMAIL and TFC_PASSWORD to ${credentialsFilePath()}.`,
  };
}

export async function getTfcSessionState(
  detailed: boolean = true,
): Promise<TfcSessionState> {
  return withBrowserPageLock(async () => {
    const page = await getTfcPage(TFC_DASHBOARD_URL);
    const auth = await ensureAuthenticated(page);
    const url = page.url();
    const hasVault = hasAutoLoginCredentials();
    const checkedAtPkt = formatPktTimestamp();

    if (!auth.signedIn) {
      return {
        url,
        signedIn: false,
        onDashboard: false,
        agencyName: null,
        balanceText: null,
        balancePkr: null,
        portalPsfMarginPkr: null,
        bookingCounts: null,
        hasAutoLoginVault: hasVault,
        autoLoginAttempted: auth.autoLoginAttempted,
        cdpPort: CDP_PORT,
        checkedAtPkt,
        hint: auth.hint,
      };
    }

    let agencyName: string | null = null;
    let balanceText: string | null = null;
    let balancePkr: number | null = null;
    let portalPsfMarginPkr: number | null = null;
    let bookingCounts: TfcSessionState["bookingCounts"] = null;

    if (detailed) {
      const apiMeta = await page
        .evaluate(async (baseUrl: string) => {
          const token =
            localStorage.getItem("frontend_token") ??
            localStorage.getItem("token") ??
            null;
          const headers: Record<string, string> = { accept: "application/json" };
          if (token) headers.authorization = token.startsWith("Bearer ") ? token : `Bearer ${token}`;

          const safeJson = async (path: string) => {
            try {
              const r = await fetch(`${baseUrl}${path}`, { credentials: "include", headers });
              return r.ok ? ((await r.json()) as Record<string, unknown>) : null;
            } catch {
              return null;
            }
          };

          const [profile, ledger, counts, margin] = await Promise.all([
            safeJson("/api/auth/profile"),
            safeJson("/api/payment/ledger/me"),
            safeJson("/api/bookings/my-counts"),
            safeJson("/api/sector/getMargin"),
          ]);
          return { profile, ledger, counts, margin };
        }, TFC_BASE_URL)
        .catch(() => null);

      const profileData = apiMeta?.profile?.data as Record<string, unknown> | undefined;
      if (profileData) {
        agencyName =
          (typeof profileData.companyName === "string" && profileData.companyName) ||
          (typeof profileData.name === "string" && profileData.name) ||
          null;
      }

      const closing = apiMeta?.ledger?.closingBalance;
      if (typeof closing === "number" && Number.isFinite(closing)) {
        balancePkr = closing;
        balanceText = `Balance: ${closing.toLocaleString("en-US")} PKR`;
      } else {
        const bodyText = await page
          .evaluate(() => document.body?.innerText ?? "")
          .catch(() => "");
        const m = bodyText.match(TFC_SELECTORS.dashboard.balanceText);
        balanceText = m ? m[0].replace(/\s+/g, " ").trim() : null;
        balancePkr = parseBalancePkr(balanceText);
      }

      const countsData = apiMeta?.counts?.data as Record<string, unknown> | undefined;
      if (countsData) {
        bookingCounts = {
          confirmed: Number(countsData.confirmed ?? 0),
          hold: Number(countsData.hold ?? 0),
          cancelled: Number(countsData.cancelled ?? 0),
          total: Number(countsData.total ?? 0),
        };
      }

      const marginData = apiMeta?.margin?.data as Record<string, unknown> | undefined;
      if (marginData && typeof marginData.value === "number") {
        portalPsfMarginPkr = marginData.value;
      }
    }

    return {
      url,
      signedIn: true,
      onDashboard: /\/dashboard(\b|\/|\?|$)/i.test(url),
      agencyName,
      balanceText,
      balancePkr,
      portalPsfMarginPkr,
      bookingCounts,
      hasAutoLoginVault: hasVault,
      autoLoginAttempted: auth.autoLoginAttempted,
      cdpPort: CDP_PORT,
      checkedAtPkt,
    };
  });
}
