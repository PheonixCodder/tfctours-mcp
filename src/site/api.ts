import { resolve } from "node:path";
import type { Page } from "playwright-core";
import {
  TFC_BASE_URL,
  TFC_DASHBOARD_URL,
  TFC_LOGIN_URL,
  getTfcPage,
  resetTfcBrowserConnection,
  withBrowserPageLock,
} from "../chrome.js";
import { logger } from "../logger.js";
import {
  TfcCooldownError,
  assertTfcCircuitClosed,
  defaultTfcCooldownFilePath,
  detectTfcChallengeBody,
  isTfcCircuitBreakerStatus,
  tripTfcCircuitBreaker,
  waitForTfcPacingSlot,
  type TfcPacingOptions,
} from "./pacing.js";
import { ensureAuthenticated } from "./session.js";

/**
 * Strictly Read-Only API Path Allowlist (CONST-SEC-01).
 * Any mutation endpoint (booking, hold, confirm, cancel, deposit, finance, save query) is hard-blocked.
 */
const ALLOWED_GET_PATTERNS: readonly RegExp[] = [
  /^\/api\/auth\/profile(\?.*)?$/i,
  /^\/api\/bookings\/my-counts(\?.*)?$/i,
  /^\/api\/payment\/ledger\/me(\?.*)?$/i,
  /^\/api\/sector\/getMargin(\?.*)?$/i,
  /^\/api\/umrahpackages\/?(\?.*)?$/i,
  /^\/api\/sector\/getUnifiedGroups(\?.*)?$/i,
  /^\/api\/group-ticketing(\?.*)?$/i,
  /^\/api\/bookings\/getBookedSeats(\?.*)?$/i,
  /^\/api\/bookings\/my-booked-seats(\?.*)?$/i,
  /^\/api\/hotels\/all(\?.*)?$/i,
  /^\/api\/ummrah-visa(\?.*)?$/i,
  /^\/api\/transport-route-rates(\?.*)?$/i,
  /^\/api\/tour-visa-rates(\?.*)?$/i,
  /^\/api\/flight-search\/bookings(\?.*)?$/i,
  /^\/api\/bookings(\?.*)?$/i,
  /^\/api\/umrah-bookings\/my-bookings(\?.*)?$/i,
  /^\/api\/umrah-calculator\/user(\?.*)?$/i,
  /^\/api\/tour-calculator\/user(\?.*)?$/i,
  /^\/api\/specialOffer\/getSpecialOffers(\?.*)?$/i,
];

export function isAllowedReadOnlyApiPath(apiPath: string): boolean {
  const normalized = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  if (
    /\/(book|hold|confirm|cancel|pay|deposit|delete|remove|create|update|save)\b/i.test(
      normalized,
    )
  ) {
    return false;
  }
  return ALLOWED_GET_PATTERNS.some((re) => re.test(normalized));
}

export function assertReadOnlyApiPath(apiPath: string): void {
  if (!isAllowedReadOnlyApiPath(apiPath)) {
    throw new Error(
      `Blocked by CONST-SEC-01 read-only API allowlist: "${apiPath}" is not permitted.`,
    );
  }
}

interface BrowserGetResponse {
  ok: boolean;
  status: number;
  text: string;
  contentType?: string | null;
  cfMitigated?: string | null;
}

const recentRefreshWindowByKey = new Map<string, number>();

export function resetTfcAuthRefreshHistory(): void {
  recentRefreshWindowByKey.clear();
}

const BROWSER_EVALUATE_OUTER_TIMEOUT_MS = 55_000;

async function executeBrowserGet(
  page: Page,
  fullUrl: string,
): Promise<BrowserGetResponse> {
  let outerTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const evalPromise = page.evaluate(async (url: string) => {
      const token =
        localStorage.getItem("frontend_token") ??
        localStorage.getItem("token") ??
        localStorage.getItem("accessToken") ??
        localStorage.getItem("authToken") ??
        sessionStorage.getItem("frontend_token") ??
        sessionStorage.getItem("token") ??
        null;
      const headers: Record<string, string> = {
        accept: "application/json",
      };
      if (token) {
        headers.authorization = token.startsWith("Bearer ")
          ? token
          : `Bearer ${token}`;
      }
      const res = await fetch(url, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers,
        signal: AbortSignal.timeout(45_000),
      });
      const text = await res.text();
      return {
        ok: res.ok,
        status: res.status,
        text,
        contentType: res.headers.get("content-type"),
        cfMitigated: res.headers.get("cf-mitigated"),
      };
    }, fullUrl);

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      outerTimer = setTimeout(() => {
        reject(
          new Error(
            `TFC browser evaluate timed out after ${BROWSER_EVALUATE_OUTER_TIMEOUT_MS}ms (CDP tab hung/throttled).`,
          ),
        );
      }, BROWSER_EVALUATE_OUTER_TIMEOUT_MS);
    });

    return await Promise.race([evalPromise, timeoutPromise]);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      /timeout|timed out|target closed|browser has been closed|execution context was destroyed|cdp/i.test(
        msg,
      )
    ) {
      resetTfcBrowserConnection();
    }
    throw err;
  } finally {
    if (outerTimer !== undefined) {
      clearTimeout(outerTimer);
    }
  }
}

export interface TfcApiGetOptions {
  pacing?: TfcPacingOptions;
  page?: Page;
}

function assertResponseSafeFromBreaker(
  result: BrowserGetResponse,
  apiPath: string,
  pacing?: TfcPacingOptions,
  afterRefresh = false,
): void {
  const suffix = afterRefresh ? " after session refresh" : "";
  if (isTfcCircuitBreakerStatus(result.status)) {
    const state = tripTfcCircuitBreaker({
      status: result.status,
      reason: `TFC API GET ${apiPath} returned HTTP ${result.status}${suffix}`,
      cooldownFilePath: pacing?.cooldownFilePath,
      nowFn: pacing?.nowFn,
    });
    throw new TfcCooldownError({
      status: state.status,
      reason: state.reason,
      cooldownUntilIso: state.cooldownUntilIso,
    });
  }

  const challengeReason = detectTfcChallengeBody(
    result.text,
    result.contentType ?? null,
    result.cfMitigated ?? null,
  );
  if (challengeReason) {
    const state = tripTfcCircuitBreaker({
      status: "challenge",
      reason: `TFC API GET ${apiPath}${suffix}: ${challengeReason}`,
      cooldownFilePath: pacing?.cooldownFilePath,
      nowFn: pacing?.nowFn,
    });
    throw new TfcCooldownError({
      status: state.status,
      reason: state.reason,
      cooldownUntilIso: state.cooldownUntilIso,
    });
  }
}

export function createTfcUnauthorizedRefreshHandler(
  page: Page,
  pacing?: TfcPacingOptions,
): () => Promise<boolean> {
  return async (): Promise<boolean> => {
    const cooldownKey = resolve(
      pacing?.cooldownFilePath ?? defaultTfcCooldownFilePath(),
    );
    const nowMs = (pacing?.nowFn ?? Date.now)();
    const prevAttemptMs = recentRefreshWindowByKey.get(cooldownKey);
    if (prevAttemptMs !== undefined && nowMs - prevAttemptMs < 120_000) {
      const state = tripTfcCircuitBreaker({
        status: 401,
        reason: "Repeated 401 Unauthorized responses within 120s window",
        cooldownFilePath: pacing?.cooldownFilePath,
        nowFn: pacing?.nowFn,
      });
      throw new TfcCooldownError({
        status: state.status,
        reason: state.reason,
        cooldownUntilIso: state.cooldownUntilIso,
      });
    }
    recentRefreshWindowByKey.set(cooldownKey, nowMs);

    await page
      .evaluate(() => {
        const keys = [
          "frontend_token",
          "token",
          "accessToken",
          "authToken",
        ];
        for (const k of keys) {
          localStorage.removeItem(k);
          sessionStorage.removeItem(k);
        }
      })
      .catch(() => undefined);

    await waitForTfcPacingSlot(pacing);
    const loginResp = await page.goto(TFC_LOGIN_URL, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    if (loginResp && isTfcCircuitBreakerStatus(loginResp.status())) {
      const state = tripTfcCircuitBreaker({
        status: loginResp.status(),
        reason: `TFC login navigation returned HTTP ${loginResp.status()}`,
        cooldownFilePath: pacing?.cooldownFilePath,
        nowFn: pacing?.nowFn,
      });
      throw new TfcCooldownError({
        status: state.status,
        reason: state.reason,
        cooldownUntilIso: state.cooldownUntilIso,
      });
    }
    const html = await page.content().catch(() => "");
    const loginChallenge = detectTfcChallengeBody(
      html,
      loginResp?.headers?.()["content-type"] ?? null,
      loginResp?.headers?.()["cf-mitigated"] ?? null,
    );
    if (loginChallenge) {
      const state = tripTfcCircuitBreaker({
        status: "challenge",
        reason: `TFC login navigation: ${loginChallenge}`,
        cooldownFilePath: pacing?.cooldownFilePath,
        nowFn: pacing?.nowFn,
      });
      throw new TfcCooldownError({
        status: state.status,
        reason: state.reason,
        cooldownUntilIso: state.cooldownUntilIso,
      });
    }

    const reauth = await ensureAuthenticated(page, pacing);
    if (!reauth.signedIn) {
      assertTfcCircuitClosed(pacing);
      const state = tripTfcCircuitBreaker({
        status: 401,
        reason:
          reauth.hint ??
          "TFC session refresh could not re-authenticate; halting login retries.",
        cooldownFilePath: pacing?.cooldownFilePath,
        nowFn: pacing?.nowFn,
      });
      throw new TfcCooldownError({
        status: state.status,
        reason: state.reason,
        cooldownUntilIso: state.cooldownUntilIso,
      });
    }
    return true;
  };
}

/**
 * Executes a single paced, circuit-guarded read-only GET inside an already-acquired `withBrowserPageLock`.
 */
export async function tfcApiGetJsonLocked<T = unknown>(
  page: Page,
  apiPath: string,
  options?: {
    pacing?: TfcPacingOptions;
    onUnauthorizedRefresh?: () => Promise<boolean>;
  },
): Promise<T> {
  assertReadOnlyApiPath(apiPath);
  assertTfcCircuitClosed(options?.pacing);

  const fullUrl = `${TFC_BASE_URL}${apiPath.startsWith("/") ? apiPath : `/${apiPath}`}`;
  await waitForTfcPacingSlot(options?.pacing);
  let result = await executeBrowserGet(page, fullUrl);

  assertResponseSafeFromBreaker(result, apiPath, options?.pacing, false);

  // Single-attempt 401 auto-recovery: if token expired, clear all 6 keys, re-authenticate once, and retry.
  if (result.status === 401 && options?.onUnauthorizedRefresh) {
    logger.warn("TFC API returned 401; attempting single session refresh", {
      apiPath,
    });
    const refreshed = await options.onUnauthorizedRefresh();
    if (refreshed) {
      await waitForTfcPacingSlot(options?.pacing);
      result = await executeBrowserGet(page, fullUrl);
      assertResponseSafeFromBreaker(result, apiPath, options?.pacing, true);
      if (result.status === 401) {
        const state = tripTfcCircuitBreaker({
          status: 401,
          reason: `TFC API GET ${apiPath} still returned HTTP 401 after session refresh`,
          cooldownFilePath: options?.pacing?.cooldownFilePath,
          nowFn: options?.pacing?.nowFn,
        });
        throw new TfcCooldownError({
          status: state.status,
          reason: state.reason,
          cooldownUntilIso: state.cooldownUntilIso,
        });
      }
    }
  }

  if (!result.ok) {
    logger.warn("TFC read-only API call failed", {
      apiPath,
      status: result.status,
    });
    throw new Error(
      `TFC API GET ${apiPath} failed with HTTP ${result.status}.`,
    );
  }

  return JSON.parse(result.text) as T;
}

export async function tfcApiGetJson<T = unknown>(
  apiPath: string,
  options?: TfcApiGetOptions,
): Promise<T> {
  assertReadOnlyApiPath(apiPath);
  assertTfcCircuitClosed(options?.pacing);

  return withBrowserPageLock(async () => {
    assertTfcCircuitClosed(options?.pacing);
    const page = options?.page ?? (await getTfcPage(TFC_DASHBOARD_URL));
    const auth = await ensureAuthenticated(page, options?.pacing);
    if (!auth.signedIn) {
      assertTfcCircuitClosed(options?.pacing);
      throw new Error(
        auth.hint ??
          "Not signed in to groups.tfctours.com. Run `npm run login` first.",
      );
    }

    return tfcApiGetJsonLocked<T>(page, apiPath, {
      pacing: options?.pacing,
      onUnauthorizedRefresh: createTfcUnauthorizedRefreshHandler(
        page,
        options?.pacing,
      ),
    });
  });
}
