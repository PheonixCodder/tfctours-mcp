import type { Page } from "playwright-core";
import { TFC_BASE_URL, TFC_DASHBOARD_URL, TFC_LOGIN_URL, getTfcPage, withBrowserPageLock } from "../chrome.js";
import { logger } from "../logger.js";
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
  if (/\/(book|hold|confirm|cancel|pay|deposit|delete|remove|create|update|save)\b/i.test(normalized)) {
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

async function executeBrowserGet(
  page: Page,
  fullUrl: string,
): Promise<{ ok: boolean; status: number; text: string }> {
  return page.evaluate(async (url: string) => {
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
      headers.authorization = token.startsWith("Bearer ") ? token : `Bearer ${token}`;
    }
    const res = await fetch(url, {
      method: "GET",
      credentials: "include",
      headers,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  }, fullUrl);
}

export async function tfcApiGetJson<T = unknown>(apiPath: string): Promise<T> {
  assertReadOnlyApiPath(apiPath);
  const fullUrl = `${TFC_BASE_URL}${apiPath.startsWith("/") ? apiPath : `/${apiPath}`}`;

  return withBrowserPageLock(async () => {
    const page = await getTfcPage(TFC_DASHBOARD_URL);
    const auth = await ensureAuthenticated(page);
    if (!auth.signedIn) {
      throw new Error(
        auth.hint ?? "Not signed in to groups.tfctours.com. Run `npm run login` first.",
      );
    }

    let result = await executeBrowserGet(page, fullUrl);

    // Single-attempt 401 auto-recovery: if frontend_token expired mid-day, clear it, re-authenticate once, and retry.
    if (result.status === 401) {
      logger.warn("TFC API returned 401; attempting single session refresh", { apiPath });
      await page
        .evaluate(() => {
          localStorage.removeItem("frontend_token");
          localStorage.removeItem("token");
        })
        .catch(() => undefined);
      await page.goto(TFC_LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 30_000 });
      const reauth = await ensureAuthenticated(page);
      if (reauth.signedIn) {
        result = await executeBrowserGet(page, fullUrl);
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
  });
}
