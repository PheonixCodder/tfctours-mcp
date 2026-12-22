import type { Page } from "playwright-core";
import {
  credentialsFilePath,
  hasAutoLoginCredentials,
  loadAutoLoginCredentials,
} from "../auth-vault.js";
import {
  CDP_PORT,
  TFC_DASHBOARD_URL,
  TFC_LOGIN_URL,
  getTfcPage,
  withBrowserPageLock,
} from "../chrome.js";
import { logger } from "../logger.js";
import { formatPktTimestamp } from "../platform.js";
import {
  createTfcUnauthorizedRefreshHandler,
  tfcApiGetJsonLocked,
} from "./api.js";
import {
  TfcCooldownError,
  assertTfcCircuitClosed,
  detectTfcChallengeBody,
  isTfcCircuitBreakerStatus,
  readTfcCooldownState,
  tripTfcCircuitBreaker,
  waitForTfcPacingSlot,
  type TfcCooldownState,
  type TfcPacingOptions,
} from "./pacing.js";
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
  cooldown?: TfcCooldownState | null;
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

async function isChallengeVisible(page: Page): Promise<boolean> {
  const widgetVisible = await page
    .locator(TFC_SELECTORS.login.captchaOr2fa)
    .first()
    .isVisible()
    .catch(() => false);
  if (widgetVisible) return true;
  const contentFn = (page as { content?: () => Promise<string> }).content;
  if (typeof contentFn !== "function") return false;
  const html = await contentFn.call(page).catch(() => "");
  return detectTfcChallengeBody(html) !== null;
}

async function attemptSingleAutoLogin(
  page: Page,
  pacingOptions?: TfcPacingOptions,
): Promise<{
  attempted: boolean;
  succeeded: boolean;
  reason?: string;
}> {
  if (await isChallengeVisible(page)) {
    logger.warn("Auto-login aborted: CAPTCHA or 2FA challenge detected");
    const state = tripTfcCircuitBreaker({
      status: "challenge",
      reason: "CAPTCHA or 2FA challenge detected on groups.tfctours.com",
      cooldownFilePath: pacingOptions?.cooldownFilePath,
      nowFn: pacingOptions?.nowFn,
    });
    return {
      attempted: hasAutoLoginCredentials(),
      succeeded: false,
      reason: `CAPTCHA or 2FA challenge detected (60-minute cooldown until ${state.cooldownUntilIso}); sign in manually via \`npm run login\`.`,
    };
  }

  const creds = loadAutoLoginCredentials();
  if (!creds) {
    return { attempted: false, succeeded: false, reason: "no_vault" };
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

  await waitForTfcPacingSlot(pacingOptions);
  await submitBtn.click();
  await page
    .waitForURL(
      (u) => !LOGIN_URL_RE.test(u.pathname) && u.pathname !== "/" && u.pathname !== "",
      { timeout: 15_000 },
    )
    .catch(() => undefined);
  await page.waitForTimeout(1_500);

  if (await isChallengeVisible(page)) {
    logger.warn("Auto-login encountered post-submit CAPTCHA or 2FA challenge");
    const state = tripTfcCircuitBreaker({
      status: "challenge",
      reason: "CAPTCHA or 2FA challenge appeared after TFC login submission",
      cooldownFilePath: pacingOptions?.cooldownFilePath,
      nowFn: pacingOptions?.nowFn,
    });
    return {
      attempted: true,
      succeeded: false,
      reason: `CAPTCHA or 2FA challenge detected after login (60-minute cooldown until ${state.cooldownUntilIso}); sign in manually via \`npm run login\`.`,
    };
  }

  if (await isSignedOut(page)) {
    logger.warn("Auto-login did not leave login/public page; tripping cooldown without retry", {
      url: page.url(),
    });
    const state = tripTfcCircuitBreaker({
      status: 401,
      reason: "Auto-login did not complete; halting repeat login attempts",
      cooldownFilePath: pacingOptions?.cooldownFilePath,
      nowFn: pacingOptions?.nowFn,
    });
    return {
      attempted: true,
      succeeded: false,
      reason: `Auto-login did not complete (cooldown active until ${state.cooldownUntilIso}; check credentials in ~/.tfctours-mcp/.env or sign in manually via \`npm run login\`).`,
    };
  }

  return { attempted: true, succeeded: true };
}

export async function ensureAuthenticated(
  page: Page,
  pacingOptions?: TfcPacingOptions,
): Promise<{
  signedIn: boolean;
  autoLoginAttempted: boolean;
  hint?: string;
}> {
  assertTfcCircuitClosed(pacingOptions);

  if (!(await isSignedOut(page))) {
    return { signedIn: true, autoLoginAttempted: false };
  }

  if (!LOGIN_URL_RE.test(page.url())) {
    await waitForTfcPacingSlot(pacingOptions);
    const loginResponse = await page.goto(TFC_LOGIN_URL, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    if (loginResponse && isTfcCircuitBreakerStatus(loginResponse.status())) {
      const state = tripTfcCircuitBreaker({
        status: loginResponse.status(),
        reason: `TFC login page returned HTTP ${loginResponse.status()}`,
        cooldownFilePath: pacingOptions?.cooldownFilePath,
        nowFn: pacingOptions?.nowFn,
      });
      throw new TfcCooldownError({
        status: state.status,
        reason: state.reason,
        cooldownUntilIso: state.cooldownUntilIso,
      });
    }
    const contentFn = (page as { content?: () => Promise<string> }).content;
    const html =
      typeof contentFn === "function"
        ? await contentFn.call(page).catch(() => "")
        : "";
    const challenge = detectTfcChallengeBody(html);
    if (challenge) {
      const state = tripTfcCircuitBreaker({
        status: "challenge",
        reason: `TFC login page: ${challenge}`,
        cooldownFilePath: pacingOptions?.cooldownFilePath,
        nowFn: pacingOptions?.nowFn,
      });
      throw new TfcCooldownError({
        status: state.status,
        reason: state.reason,
        cooldownUntilIso: state.cooldownUntilIso,
      });
    }
    await page.waitForTimeout(1_000);
  }

  const attempt = await attemptSingleAutoLogin(page, pacingOptions);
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
  pacingOptions?: TfcPacingOptions,
): Promise<TfcSessionState> {
  const existingCooldown = readTfcCooldownState(pacingOptions);
  const hasVault = hasAutoLoginCredentials();

  if (existingCooldown?.active) {
    return {
      url: TFC_DASHBOARD_URL,
      signedIn: false,
      onDashboard: false,
      agencyName: null,
      balanceText: null,
      balancePkr: null,
      portalPsfMarginPkr: null,
      bookingCounts: null,
      hasAutoLoginVault: hasVault,
      autoLoginAttempted: false,
      cdpPort: CDP_PORT,
      checkedAtPkt: formatPktTimestamp(),
      cooldown: existingCooldown,
      hint: `TFC portal circuit breaker is open until ${existingCooldown.cooldownUntilIso} (${String(existingCooldown.status)}: ${existingCooldown.reason}).`,
    };
  }

  return withBrowserPageLock(async () => {
    const page = await getTfcPage(TFC_DASHBOARD_URL);
    const checkedAtPkt = formatPktTimestamp();

    try {
      const auth = await ensureAuthenticated(page, pacingOptions);
      const url = page.url();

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
          cooldown: readTfcCooldownState(pacingOptions),
          hint: auth.hint,
        };
      }

      let agencyName: string | null = null;
      let balanceText: string | null = null;
      let balancePkr: number | null = null;
      let portalPsfMarginPkr: number | null = null;
      let bookingCounts: TfcSessionState["bookingCounts"] = null;

      let profileAuthFailed = false;
      const onUnauthorizedRefresh = createTfcUnauthorizedRefreshHandler(
        page,
        pacingOptions,
      );

      if (detailed) {
        const safeGet = async (
          apiPath: string,
        ): Promise<Record<string, unknown> | null> => {
          try {
            return await tfcApiGetJsonLocked<Record<string, unknown>>(
              page,
              apiPath,
              { pacing: pacingOptions, onUnauthorizedRefresh },
            );
          } catch (err: unknown) {
            if (err instanceof TfcCooldownError) throw err;
            const msg = err instanceof Error ? err.message : String(err);
            if (
              apiPath === "/api/auth/profile" &&
              /\b401\b|unauthoriz|not signed in/i.test(msg)
            ) {
              profileAuthFailed = true;
            }
            return null;
          }
        };

        const profile = await safeGet("/api/auth/profile");
        if (profileAuthFailed) {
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
            cooldown: readTfcCooldownState(pacingOptions),
            hint: "TFC session returned 401 Unauthorized on /api/auth/profile; run `npm run login` to re-authenticate.",
          };
        }
        const ledger = await safeGet("/api/payment/ledger/me");
        const counts = await safeGet("/api/bookings/my-counts");
        const margin = await safeGet("/api/sector/getMargin");

        const profileData = profile?.data as Record<string, unknown> | undefined;
        if (profileData) {
          agencyName =
            (typeof profileData.companyName === "string" && profileData.companyName) ||
            (typeof profileData.name === "string" && profileData.name) ||
            null;
        }

        const closing = ledger?.closingBalance;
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

        const countsData = counts?.data as Record<string, unknown> | undefined;
        if (countsData) {
          bookingCounts = {
            confirmed: Number(countsData.confirmed ?? 0),
            hold: Number(countsData.hold ?? 0),
            cancelled: Number(countsData.cancelled ?? 0),
            total: Number(countsData.total ?? 0),
          };
        }

        const marginData = margin?.data as Record<string, unknown> | undefined;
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
        cooldown: readTfcCooldownState(pacingOptions),
      };
    } catch (err: unknown) {
      if (err instanceof TfcCooldownError) {
        return {
          url: page.url(),
          signedIn: false,
          onDashboard: false,
          agencyName: null,
          balanceText: null,
          balancePkr: null,
          portalPsfMarginPkr: null,
          bookingCounts: null,
          hasAutoLoginVault: hasVault,
          autoLoginAttempted: false,
          cdpPort: CDP_PORT,
          checkedAtPkt,
          cooldown: readTfcCooldownState(pacingOptions),
          hint: err.message,
        };
      }
      throw err;
    }
  });
}
