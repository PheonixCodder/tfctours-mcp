import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tfcApiGetJson } from "../src/site/api.js";
import { listReadOnlyBookings } from "../src/site/bookings.js";
import {
  clearCalculatorCatalogCache,
  fetchCalculatorCatalogs,
} from "../src/site/calculators.js";
import {
  clearUmrahPackagesCache,
  getInventorySummary,
} from "../src/site/packages.js";
import {
  TFC_COOLDOWN_DURATION_MS,
  TfcCooldownError,
  assertTfcCircuitClosed,
  readTfcCooldownState,
  resetTfcPacingState,
  waitForTfcPacingSlot,
} from "../src/site/pacing.js";
import { TFC_SELECTORS } from "../src/site/selectors.js";
import {
  ensureAuthenticated,
  getTfcSessionState,
} from "../src/site/session.js";
import {
  clearGroupTicketsCache,
  fetchRawGroupTickets,
} from "../src/site/tickets.js";

const mockChromeState: {
  page: Page | null;
  getTfcPageCalls: number;
} = {
  page: null,
  getTfcPageCalls: 0,
};

vi.mock("../src/chrome.js", () => ({
  CDP_PORT: 9336,
  TFC_BASE_URL: "https://groups.tfctours.com",
  TFC_DASHBOARD_URL: "https://groups.tfctours.com/dashboard",
  TFC_LOGIN_URL: "https://groups.tfctours.com/auth/login",
  withBrowserPageLock: async <T>(work: () => Promise<T>): Promise<T> => work(),
  getTfcPage: async (): Promise<Page> => {
    mockChromeState.getTfcPageCalls += 1;
    if (!mockChromeState.page) {
      throw new Error("Mock TFC Page not configured in test.");
    }
    return mockChromeState.page;
  },
}));

interface ApiResponseSpec {
  status: number;
  body: unknown;
}

function createMockTfcPage(cfg?: {
  url?: string;
  signedOut?: boolean;
  challengeVisible?: boolean;
  responses?: Record<string, ApiResponseSpec>;
}) {
  let currentUrl = cfg?.url ?? "https://groups.tfctours.com/dashboard";
  const events: string[] = [];
  let inFlight = 0;
  let maxConcurrent = 0;
  let loginClicks = 0;
  let apiCallsCount = 0;

  const pageStub = {
    url: (): string => currentUrl,
    isClosed: (): boolean => false,
    waitForLoadState: async (): Promise<void> => undefined,
    waitForTimeout: async (): Promise<void> => undefined,
    waitForURL: async (): Promise<void> => undefined,
    goto: async (targetUrl: string) => {
      currentUrl = targetUrl;
      return { status: () => 200 };
    },
    evaluate: async (_fn: unknown, arg?: unknown): Promise<unknown> => {
      if (typeof arg !== "string") {
        return "";
      }
      const u = new URL(arg);
      const pathOnly = u.pathname;
      apiCallsCount += 1;
      inFlight += 1;
      if (inFlight > maxConcurrent) maxConcurrent = inFlight;
      events.push(`start:${pathOnly}`);

      // Yield across two microtask ticks so concurrent Promise.all would visibly overlap
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 5));

      events.push(`end:${pathOnly}`);
      inFlight -= 1;

      const spec = cfg?.responses?.[pathOnly] ?? {
        status: 200,
        body: { success: true, data: [] },
      };
      return {
        ok: spec.status >= 200 && spec.status < 300,
        status: spec.status,
        text: JSON.stringify(spec.body),
      };
    },
    locator: (selector: string) => ({
      first: () => ({
        isVisible: async (): Promise<boolean> => {
          if (selector === 'a[href*="/auth/login"]') {
            return cfg?.signedOut === true;
          }
          if (selector === TFC_SELECTORS.login.captchaOr2fa) {
            return cfg?.challengeVisible === true;
          }
          return false;
        },
        isChecked: async (): Promise<boolean> => false,
        fill: async (): Promise<void> => undefined,
        check: async (): Promise<void> => undefined,
        click: async (): Promise<void> => {
          loginClicks += 1;
        },
      }),
    }),
  };

  return {
    page: pageStub as unknown as Page,
    events,
    get maxConcurrent(): number {
      return maxConcurrent;
    },
    get loginClicks(): number {
      return loginClicks;
    },
    get apiCallsCount(): number {
      return apiCallsCount;
    },
  };
}

// covers: Spec 0012 AC-1, AC-2, AC-3, AC-4 (CONST-SYNC-02 / Spec 0044)
describe("TFC Anti-Burst Pacing, 60-Minute Circuit Breaker & Sequential API Execution", () => {
  const tempDirs: string[] = [];
  let prevHomeEnv: string | undefined;

  beforeEach(() => {
    prevHomeEnv = process.env.TFC_MCP_HOME;
    const dir = mkdtempSync(join(tmpdir(), "tfc-pacing-test-"));
    tempDirs.push(dir);
    process.env.TFC_MCP_HOME = dir;
    mockChromeState.page = null;
    mockChromeState.getTfcPageCalls = 0;
    clearGroupTicketsCache();
    clearCalculatorCatalogCache();
    clearUmrahPackagesCache();
    resetTfcPacingState();
  });

  afterEach(() => {
    resetTfcPacingState();
    clearGroupTicketsCache();
    clearCalculatorCatalogCache();
    clearUmrahPackagesCache();
    if (prevHomeEnv === undefined) {
      delete process.env.TFC_MCP_HOME;
    } else {
      process.env.TFC_MCP_HOME = prevHomeEnv;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  it("enforces 4,000-8,000ms randomized human jitter between consecutive API calls and 0ms default in Vitest", async () => {
    const cooldownFilePath = join(tempDirs[0]!, "cooldown-jitter.json");
    let clockMs = 5_000_000;
    const sleepCalls: number[] = [];
    const sleepFn = async (ms: number): Promise<void> => {
      sleepCalls.push(ms);
      clockMs += ms;
    };

    // Call 1: runs immediately (0ms wait)
    expect(
      await waitForTfcPacingSlot({
        cooldownFilePath,
        sleepFn,
        randomFn: () => 0.5,
        nowFn: () => clockMs,
      }),
    ).toBe(0);

    // Call 2: random=0.5 -> 6,000ms target minus 1,000ms elapsed = 5,000ms sleep
    clockMs += 1_000;
    expect(
      await waitForTfcPacingSlot({
        cooldownFilePath,
        sleepFn,
        randomFn: () => 0.5,
        nowFn: () => clockMs,
      }),
    ).toBe(5_000);

    // Call 3: random=0 -> 4,000ms lower bound
    expect(
      await waitForTfcPacingSlot({
        cooldownFilePath,
        sleepFn,
        randomFn: () => 0,
        nowFn: () => clockMs,
      }),
    ).toBe(4_000);

    // Call 4: random=0.9999 -> 8,000ms upper bound
    expect(
      await waitForTfcPacingSlot({
        cooldownFilePath,
        sleepFn,
        randomFn: () => 0.999_9,
        nowFn: () => clockMs,
      }),
    ).toBe(8_000);

    expect(sleepCalls).toEqual([5_000, 4_000, 8_000]);

    // Default Vitest mode without injected sleepFn/overrides uses 0ms jitter
    const fastPath = join(tempDirs[0]!, "cooldown-fast.json");
    expect(await waitForTfcPacingSlot({ cooldownFilePath: fastPath })).toBe(0);
    expect(await waitForTfcPacingSlot({ cooldownFilePath: fastPath })).toBe(0);
  });

  it("trips 60-minute circuit breaker on HTTP 429 and 503 with 0 retries and surfaces cooldown in getTfcSessionState", async () => {
    const cooldownFilePath = join(tempDirs[0]!, "cooldown-429.json");
    let clockMs = Date.parse("2026-12-08T15:00:00.000Z");
    const pacing = {
      cooldownFilePath,
      nowFn: () => clockMs,
      sleepFn: async (ms: number): Promise<void> => {
        clockMs += ms;
      },
      randomFn: () => 0.5,
    };

    const mock429 = createMockTfcPage({
      responses: {
        "/api/umrahpackages/": { status: 429, body: { message: "Too Many Requests" } },
      },
    });
    mockChromeState.page = mock429.page;

    await expect(
      tfcApiGetJson("/api/umrahpackages/", { pacing, page: mock429.page }),
    ).rejects.toBeInstanceOf(TfcCooldownError);
    expect(mock429.apiCallsCount).toBe(1);

    const state429 = readTfcCooldownState({ cooldownFilePath, nowFn: () => clockMs });
    expect(state429?.active).toBe(true);
    expect(state429?.status).toBe(429);
    expect(Date.parse(state429!.cooldownUntilIso) - clockMs).toBe(
      TFC_COOLDOWN_DURATION_MS,
    );

    // Subsequent API call fails immediately without touching browser
    const prevPageCalls = mockChromeState.getTfcPageCalls;
    await expect(
      tfcApiGetJson("/api/sector/getMargin", { pacing }),
    ).rejects.toBeInstanceOf(TfcCooldownError);
    expect(mockChromeState.getTfcPageCalls).toBe(prevPageCalls);

    // Advancing clock beyond 60m clears cooldown
    clockMs += TFC_COOLDOWN_DURATION_MS + 1_000;
    expect(() =>
      assertTfcCircuitClosed({ cooldownFilePath, nowFn: () => clockMs }),
    ).not.toThrow();

    // Now simulate HTTP 503 during fetchRawGroupTickets (on second sequential call /api/group-ticketing):
    // must NOT be swallowed by catch() and must trip default HOME_DIR/cooldown.json!
    const mock503 = createMockTfcPage({
      responses: {
        "/api/sector/getUnifiedGroups": { status: 200, body: { data: [] } },
        "/api/group-ticketing": { status: 503, body: { error: "Service Unavailable" } },
        "/api/sector/getMargin": { status: 200, body: { data: { value: 1000 } } },
      },
    });
    mockChromeState.page = mock503.page;

    await expect(fetchRawGroupTickets(true)).rejects.toMatchObject({
      status: 503,
    });
    // /api/sector/getMargin must NOT have been called after 503!
    expect(mock503.events).toEqual([
      "start:/api/sector/getUnifiedGroups",
      "end:/api/sector/getUnifiedGroups",
      "start:/api/group-ticketing",
      "end:/api/group-ticketing",
    ]);

    // getTfcSessionState exposes cooldown without hitting Chrome
    const callsBeforeStatus = mockChromeState.getTfcPageCalls;
    const status = await getTfcSessionState(true);
    expect(status.signedIn).toBe(false);
    expect(status.cooldown?.active).toBe(true);
    expect(status.cooldown?.status).toBe(503);
    expect(mockChromeState.getTfcPageCalls).toBe(callsBeforeStatus);
  });

  it("trips 60-minute 'challenge' circuit breaker when CAPTCHA/2FA appears on login", async () => {
    const cooldownFilePath = join(tempDirs[0]!, "cooldown-challenge.json");
    const clockMs = Date.parse("2026-12-08T16:00:00.000Z");
    const pacing = { cooldownFilePath, nowFn: () => clockMs };

    const challengeMock = createMockTfcPage({
      url: "https://groups.tfctours.com/auth/login",
      signedOut: true,
      challengeVisible: true,
    });

    const auth = await ensureAuthenticated(challengeMock.page, pacing);
    expect(auth.signedIn).toBe(false);
    expect(challengeMock.loginClicks).toBe(0);

    const state = readTfcCooldownState({ cooldownFilePath, nowFn: () => clockMs });
    expect(state?.active).toBe(true);
    expect(state?.status).toBe("challenge");

    await expect(
      ensureAuthenticated(challengeMock.page, pacing),
    ).rejects.toMatchObject({ status: "challenge" });
  });

  it("executes multi-endpoint TFC fetches strictly sequentially with concurrency=1 and zero Promise.all bursts", async () => {
    const mock = createMockTfcPage({
      responses: {
        "/api/sector/getUnifiedGroups": { status: 200, body: { data: [] } },
        "/api/group-ticketing": { status: 200, body: { data: [] } },
        "/api/sector/getMargin": { status: 200, body: { data: { value: 1500 } } },
        "/api/hotels/all": { status: 200, body: { data: [] } },
        "/api/ummrah-visa": { status: 200, body: [] },
        "/api/transport-route-rates": { status: 200, body: { data: [] } },
        "/api/tour-visa-rates": { status: 200, body: { data: [] } },
        "/api/umrahpackages/": { status: 200, body: { data: [] } },
        "/api/specialOffer/getSpecialOffers": { status: 200, body: { data: [] } },
        "/api/auth/profile": { status: 200, body: { data: { companyName: "Al Ramlah Travels" } } },
        "/api/payment/ledger/me": { status: 200, body: { closingBalance: 500000 } },
        "/api/bookings/my-counts": { status: 200, body: { data: { confirmed: 1, hold: 0, cancelled: 0, total: 1 } } },
        "/api/flight-search/bookings": { status: 200, body: { data: [] } },
        "/api/bookings": { status: 200, body: { data: [] } },
        "/api/umrah-bookings/my-bookings": { status: 200, body: { data: [] } },
        "/api/umrah-calculator/user": { status: 200, body: { data: [] } },
        "/api/tour-calculator/user": { status: 200, body: { data: [] } },
      },
    });
    mockChromeState.page = mock.page;

    // 1. fetchRawGroupTickets sequential order
    await fetchRawGroupTickets(true);
    expect(mock.events).toEqual([
      "start:/api/sector/getUnifiedGroups",
      "end:/api/sector/getUnifiedGroups",
      "start:/api/group-ticketing",
      "end:/api/group-ticketing",
      "start:/api/sector/getMargin",
      "end:/api/sector/getMargin",
    ]);

    // 2. fetchCalculatorCatalogs sequential order
    mock.events.length = 0;
    await fetchCalculatorCatalogs(true);
    expect(mock.events).toEqual([
      "start:/api/hotels/all",
      "end:/api/hotels/all",
      "start:/api/ummrah-visa",
      "end:/api/ummrah-visa",
      "start:/api/transport-route-rates",
      "end:/api/transport-route-rates",
      "start:/api/tour-visa-rates",
      "end:/api/tour-visa-rates",
    ]);

    // 3. getTfcSessionState(true), getInventorySummary(true), and listReadOnlyBookings()
    mock.events.length = 0;
    const session = await getTfcSessionState(true);
    expect(session.signedIn).toBe(true);
    expect(session.agencyName).toBe("Al Ramlah Travels");
    expect(session.cooldown).toBeNull();
    expect(mock.events).toEqual([
      "start:/api/auth/profile",
      "end:/api/auth/profile",
      "start:/api/payment/ledger/me",
      "end:/api/payment/ledger/me",
      "start:/api/bookings/my-counts",
      "end:/api/bookings/my-counts",
      "start:/api/sector/getMargin",
      "end:/api/sector/getMargin",
    ]);

    mock.events.length = 0;
    await getInventorySummary(true);
    expect(mock.events).toEqual([
      "start:/api/umrahpackages/",
      "end:/api/umrahpackages/",
      "start:/api/specialOffer/getSpecialOffers",
      "end:/api/specialOffer/getSpecialOffers",
    ]);

    mock.events.length = 0;
    await listReadOnlyBookings({ scope: "all", status: "all" });
    expect(mock.events).toEqual([
      "start:/api/bookings/my-counts",
      "end:/api/bookings/my-counts",
      "start:/api/flight-search/bookings",
      "end:/api/flight-search/bookings",
      "start:/api/bookings",
      "end:/api/bookings",
      "start:/api/umrah-bookings/my-bookings",
      "end:/api/umrah-bookings/my-bookings",
      "start:/api/umrah-calculator/user",
      "end:/api/umrah-calculator/user",
      "start:/api/tour-calculator/user",
      "end:/api/tour-calculator/user",
    ]);

    // Never exceeded concurrency = 1 across all operations
    expect(mock.maxConcurrent).toBe(1);
  });

  it("enforces hard <= 4 req/60s sliding-window cap across consecutive calls", async () => {
    const cooldownFilePath = join(tempDirs[0]!, "cooldown-rpm.json");
    let now = 1_700_000_000_000;
    const pacing = {
      cooldownFilePath,
      nowFn: () => now,
      randomFn: () => 0,
      sleepFn: async (ms: number) => {
        now += ms;
      },
    };

    for (let i = 0; i < 4; i += 1) {
      await waitForTfcPacingSlot(pacing);
    }

    const wait5 = await waitForTfcPacingSlot(pacing);
    expect(wait5).toBeGreaterThanOrEqual(45_000);
  });
});
