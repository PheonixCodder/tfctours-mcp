import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalCore } from "../src/core.js";
import { tfcApiGetJson, resetTfcAuthRefreshHistory } from "../src/site/api.js";
import { listReadOnlyBookings } from "../src/site/bookings.js";
import {
  calculateUmrahLandCost,
  clearCalculatorCatalogCache,
} from "../src/site/calculators.js";
import { searchLiveFlights } from "../src/site/flights.js";
import { clearUmrahPackagesCache } from "../src/site/packages.js";
import {
  TfcCooldownError,
  readTfcCooldownState,
  resetTfcPacingState,
} from "../src/site/pacing.js";
import { getTfcSessionState } from "../src/site/session.js";
import {
  clearGroupTicketsCache,
  fetchRawGroupTickets,
} from "../src/site/tickets.js";

const mockState: { page: Page | null } = { page: null };

vi.mock("../src/chrome.js", () => ({
  CDP_PORT: 9336,
  TFC_BASE_URL: "https://groups.tfctours.com",
  TFC_DASHBOARD_URL: "https://groups.tfctours.com/dashboard",
  TFC_LOGIN_URL: "https://groups.tfctours.com/auth/login",
  withBrowserPageLock: async <T>(work: () => Promise<T>): Promise<T> => work(),
  getTfcPage: async (): Promise<Page> => {
    if (!mockState.page) throw new Error("Mock TFC page missing");
    return mockState.page;
  },
}));

describe("Phase 2 Anti-Ban, 401 Recovery, Flights Listener & Calculator Runtime Fixes", () => {
  const tempDirs: string[] = [];
  let prevHome: string | undefined;

  beforeEach(() => {
    prevHome = process.env.TFC_MCP_HOME;
    const dir = mkdtempSync(join(tmpdir(), "tfc-p2-runtime-"));
    tempDirs.push(dir);
    process.env.TFC_MCP_HOME = dir;
    mockState.page = null;
    resetTfcPacingState();
    resetTfcAuthRefreshHistory();
    clearGroupTicketsCache();
    clearCalculatorCatalogCache();
    clearUmrahPackagesCache();
  });

  afterEach(() => {
    resetTfcPacingState();
    resetTfcAuthRefreshHistory();
    clearGroupTicketsCache();
    clearCalculatorCatalogCache();
    clearUmrahPackagesCache();
    if (prevHome === undefined) delete process.env.TFC_MCP_HOME;
    else process.env.TFC_MCP_HOME = prevHome;
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  it("covers: E-116 & E-123 — clears all 6 auth storage keys on 401, stops 6x booking spam, detects HTTP-200 CF HTML challenge, and marks 401 profile signedIn:false", async () => {
    const removedLocal: string[] = [];
    const removedSession: string[] = [];
    const fetchedPaths: string[] = [];
    let currentUrl = "https://groups.tfctours.com/dashboard";
    let profileCalls = 0;

    // Install global storage shims temporarily for zero-arg page.evaluate() in refresh handler
    const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
    const prevSessionStorage = (globalThis as Record<string, unknown>).sessionStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: () => "stale-jwt",
      removeItem: (k: string) => removedLocal.push(k),
    };
    (globalThis as Record<string, unknown>).sessionStorage = {
      getItem: () => null,
      removeItem: (k: string) => removedSession.push(k),
    };

    try {
      let authMarginAttempt = 0;
      const pageStub = {
        url: () => currentUrl,
        isClosed: () => false,
        content: async () => "<html><body>ok</body></html>",
        waitForLoadState: async () => undefined,
        waitForTimeout: async () => undefined,
        waitForURL: async () => undefined,
        goto: async (u: string) => {
          // Simulate silent re-auth leaving user back on /dashboard when visiting login
          currentUrl = u.includes("/auth/login")
            ? "https://groups.tfctours.com/dashboard"
            : u;
          return { status: () => 200, headers: () => ({}) };
        },
        evaluate: async (fn: unknown, arg?: unknown) => {
          if (typeof arg !== "string") {
            if (typeof fn === "function") (fn as () => void)();
            return "";
          }
          const pathOnly = new URL(arg).pathname;
          fetchedPaths.push(pathOnly);

          if (pathOnly === "/api/sector/getMargin") {
            authMarginAttempt += 1;
            if (authMarginAttempt === 1) {
              return { ok: false, status: 401, text: JSON.stringify({ message: "Unauthorized" }) };
            }
            return { ok: true, status: 200, text: JSON.stringify({ success: true, data: { value: 1000, type: "amount" } }) };
          }
          if (pathOnly === "/api/umrahpackages/") {
            return {
              ok: true,
              status: 200,
              contentType: "text/html",
              text: "<html><title>Just a moment...</title><script>window._cf_chl_opt={};</script></html>",
            };
          }
          if (pathOnly === "/api/bookings/my-counts") {
            return { ok: false, status: 401, text: JSON.stringify({ error: "Expired" }) };
          }
          if (pathOnly === "/api/auth/profile") {
            profileCalls += 1;
            return { ok: false, status: 401, text: JSON.stringify({ error: "Expired" }) };
          }
          return { ok: true, status: 200, text: JSON.stringify({ data: [] }) };
        },
        locator: () => ({
          first: () => ({
            isVisible: async () => false,
            isChecked: async () => false,
            fill: async () => undefined,
            check: async () => undefined,
            click: async () => undefined,
          }),
        }),
      } as unknown as Page;

      mockState.page = pageStub;

      // 1. Single-attempt 401 recovery clears all 4 keys in localStorage + sessionStorage (covering all 6 required keys)
      const marginRes = await tfcApiGetJson<{ data: { value: number } }>("/api/sector/getMargin", {
        page: pageStub,
      });
      expect(marginRes.data.value).toBe(1000);
      expect(removedLocal).toEqual(["frontend_token", "token", "accessToken", "authToken"]);
      expect(removedSession).toContain("frontend_token");
      expect(removedSession).toContain("token");

      // 2. Repeated 401 within 120s window stops bookings.ts before endpoints #2-#6
      fetchedPaths.length = 0;
      await expect(listReadOnlyBookings({ scope: "all" })).rejects.toBeInstanceOf(TfcCooldownError);
      expect(fetchedPaths).toEqual(["/api/bookings/my-counts"]);

      // Reset cooldown/refresh history and verify E-123 + HTTP-200 Cloudflare HTML challenge
      resetTfcPacingState();
      rmSync(join(tempDirs[0]!, "cooldown.json"), { force: true });
      resetTfcAuthRefreshHistory();

      // 3. HTTP-200 Cloudflare challenge body trips "challenge" cooldown with 0 retries
      fetchedPaths.length = 0;
      await expect(tfcApiGetJson("/api/umrahpackages/", { page: pageStub })).rejects.toMatchObject({
        status: "challenge",
      });
      expect(fetchedPaths).toEqual(["/api/umrahpackages/"]);
      expect(readTfcCooldownState()?.status).toBe("challenge");

      // 4. getTfcSessionState when /api/auth/profile stays 401 marks signedIn:false
      resetTfcPacingState();
      rmSync(join(tempDirs[0]!, "cooldown.json"), { force: true });
      resetTfcAuthRefreshHistory();
      const sessionState = await getTfcSessionState(true);
      expect(profileCalls).toBeGreaterThanOrEqual(1);
      expect(sessionState.signedIn).toBe(false);
    } finally {
      (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
      (globalThis as Record<string, unknown>).sessionStorage = prevSessionStorage;
    }
  });

  it("covers: E-104 & E-115 & E-103 — fetchRawGroupTickets fails on /api/sector/getMargin 500, and LocalCore defaults groupByFlightMatrix: true with live seat join", async () => {
    let marginStatus = 500;
    const pageStub = {
      url: () => "https://groups.tfctours.com/dashboard",
      isClosed: () => false,
      content: async () => "<html><body>ok</body></html>",
      waitForLoadState: async () => undefined,
      waitForTimeout: async () => undefined,
      evaluate: async (_fn: unknown, arg?: unknown) => {
        if (typeof arg !== "string") return "";
        const pathOnly = new URL(arg).pathname;
        if (pathOnly === "/api/sector/getMargin") {
          return {
            ok: marginStatus >= 200 && marginStatus < 300,
            status: marginStatus,
            text: JSON.stringify(
              marginStatus === 200 ? { success: true, data: { value: 1000, type: "amount" } } : { error: "500" },
            ),
          };
        }
        if (pathOnly === "/api/group-ticketing") {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              data: [
                {
                  _id: "og-priv-1",
                  sector: "LHE-JED-LHE",
                  airline: "Saudia",
                  totalSeats: 30,
                  totalSeatsAfterPartial: 7,
                  internalStatus: "Private",
                  showSeat: false,
                  flights: [{ airline: "Saudia", flightNo: "SV 735", depDate: "2026-12-04", sectorFrom: "LHE", sectorTo: "JED", baggage: "23kg", meal: "Yes" }],
                  price: { sellingAdultPriceB2B: 175000 },
                },
                {
                  _id: "og-pub-2",
                  sector: "ISB-JED-ISB",
                  airline: "PIA",
                  totalSeats: 12,
                  internalStatus: "Public",
                  showSeat: true,
                  flights: [
                    { airline: "PIA", flightNo: "PK 759", depDate: "2027-12-10", sectorFrom: "ISB", sectorTo: "JED", baggage: "30kg", meal: "Yes" },
                    { airline: "PIA", flightNo: "PK 760", depDate: "2027-12-20", sectorFrom: "JED", sectorTo: "ISB", baggage: "30kg", meal: "Yes" },
                  ],
                  price: { sellingAdultPriceB2B: 165000 },
                },
              ],
            }),
          };
        }
        if (pathOnly === "/api/sector/getUnifiedGroups") {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              data: [
                {
                  id: 101,
                  source: "mct",
                  isOwnGroup: false,
                  sector: "LHE-DXB",
                  type: "UAE ONEWAY",
                  available_no_of_pax: 4,
                  price: 70000,
                  sale_price: 70000,
                  dept_date: "2027-12-12",
                  baggage: "20+7",
                  meal: "Yes",
                  pnr: "SHAREDPNR",
                  details: [{ flight_no: "PA 410", dep_date: "2027-12-12", origin: "LHE", destination: "DXB" }],
                  airline: { airline_name: "Airblue", short_name: "PA" },
                },
                {
                  id: 202,
                  source: "al-haider",
                  isOwnGroup: false,
                  sector: "LHE-DXB",
                  type: "UAE ONEWAY",
                  available_no_of_pax: 6,
                  price: 70000,
                  sale_price: 70000,
                  dept_date: "2027-12-12",
                  pnr: "SHAREDPNR",
                  details: [{ flight_no: "PA 410", dep_date: "2027-12-12", origin: "LHE", destination: "DXB", baggage: "20+7", meal: "No" }],
                  airline: { airline_name: "Airblue", short_name: "PA" },
                },
              ],
            }),
          };
        }
        if (pathOnly === "/api/umrahpackages/") {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              data: [
                {
                  _id: "pkg-priv",
                  packageName: "Private Draft",
                  days: 15,
                  availableRooms: 20,
                  internalStatus: "Private",
                  selectedGroupTicketId: "og-priv-1",
                  flights: [],
                  hotels: [{ name: "Makkah Hotel", rating: 4, nights: 15, location: { city: "Makkah", distance: "500" } }],
                  packageTotals: { shared: 200000 },
                },
                {
                  _id: "pkg-pub",
                  packageName: "Public Offer",
                  days: 20,
                  availableRooms: 30,
                  internalStatus: "Public",
                  selectedGroupTicketId: "og-priv-1",
                  flights: [
                    { airline: "Saudia", flightNo: "SV 735", depDate: "2026-12-04", sectorFrom: "LHE", sectorTo: "JED", baggage: "23kg", meal: "Yes" },
                    { airline: "Saudia", flightNo: "SV 738", depDate: "2026-12-24", sectorFrom: "JED", sectorTo: "LHE", baggage: "46kg", meal: "Yes" },
                  ],
                  hotels: [{ name: "Makkah Hotel", rating: 4, nights: 20, location: { city: "Makkah", distance: "500" } }],
                  transports: [{ route: "JED-MAK-JED", transportType: "Bus" }],
                  visa: { visaType: "01 PAX", withTransport: true },
                  packageTotals: { shared: 290000 },
                },
              ],
            }),
          };
        }
        return { ok: true, status: 200, text: JSON.stringify({ data: [] }) };
      },
      locator: () => ({
        first: () => ({
          isVisible: async () => false,
          isChecked: async () => false,
        }),
      }),
    } as unknown as Page;

    mockState.page = pageStub;

    // 1. /api/sector/getMargin 500 must throw TfcCooldownError instead of defaulting to 0
    await expect(fetchRawGroupTickets(true)).rejects.toMatchObject({ status: 500 });

    // Clear 500 cooldown and restore 200
    resetTfcPacingState();
    rmSync(join(tempDirs[0]!, "cooldown.json"), { force: true });
    marginStatus = 200;

    // 2. LocalCore.export_alramlah defaults groupByFlightMatrix: true, excludes Private, joins seats, adds +1k margin & dedups PNR
    const exported = (await new LocalCore().export_alramlah({
      includeTickets: true,
      refresh: true,
    })) as {
      packages: { seatsAvailable: number; hotelOptions?: unknown[] }[];
      tickets: { vendorExternalRef: string; seatsAvailable: number; trueNetPkr: { adult: number } }[];
    };

    expect(exported.packages).toHaveLength(1);
    expect(exported.packages[0]?.seatsAvailable).toBe(7); // live selectedGroupTicketId og-priv-1 seats, not availableRooms: 30
    expect(exported.packages[0]?.hotelOptions).toHaveLength(1); // groupByFlightMatrix: true by default!
    expect(exported.tickets.some((t) => t.vendorExternalRef.includes("og-priv-1"))).toBe(false);
    expect(exported.tickets.some((t) => t.vendorExternalRef.includes("og-pub-2"))).toBe(true);
    const sharedPnrTicket = exported.tickets.find((t) => t.vendorExternalRef.includes("al-haider:202"));
    expect(sharedPnrTicket?.seatsAvailable).toBe(6);
    expect(sharedPnrTicket?.trueNetPkr.adult).toBe(71000); // 70,000 + 1,000 margin!
  });

  it("covers: E-113 & E-121 & E-122 — calculator Full Room 1x unit, Dec 10->11 slab proration, {data} visa, and page.off listener cleanup", async () => {
    const offListeners: unknown[] = [];
    const onListeners: unknown[] = [];

    const pageStub = {
      url: () => "https://groups.tfctours.com/dashboard/flights",
      isClosed: () => false,
      content: async () => "<html><body>ok</body></html>",
      waitForLoadState: async () => undefined,
      waitForTimeout: async () => undefined,
      on: (_evt: string, fn: unknown) => onListeners.push(fn),
      off: (_evt: string, fn: unknown) => offListeners.push(fn),
      getByRole: () => ({ first: () => ({ click: async () => undefined, isVisible: async () => false }) }),
      locator: () => {
        const emptyLoc = {
          isVisible: async () => false,
          isChecked: async () => false,
          click: async () => undefined,
          fill: async () => undefined,
          selectOption: async () => undefined,
          filter: () => emptyLoc,
          or: () => emptyLoc,
          nth: () => emptyLoc,
          first: () => emptyLoc,
          locator: () => emptyLoc,
        };
        return emptyLoc;
      },
      evaluate: async (_fn: unknown, arg?: unknown) => {
        if (typeof arg !== "string") return [];
        const pathOnly = new URL(arg).pathname;
        if (pathOnly === "/api/ummrah-visa") {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              data: [
                {
                  _id: "v-without",
                  visaName: "umrahWithoutTransport",
                  adultVisaSelling: 45000,
                  childVisaSelling: 45000,
                  infantVisaSelling: 45000,
                },
                {
                  _id: "v-with",
                  visaName: "umrahWithTransport",
                  adultVisaSelling: 50000,
                  childVisaSelling: 50000,
                  infantVisaSelling: 50000,
                },
              ],
            }),
          };
        }
        if (pathOnly === "/api/hotels/all") {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify({
              data: [
                {
                  _id: "h-prorate",
                  hotelName: "Diyar Full Room",
                  city: "Makkah",
                  distance: 500,
                  rating: 4,
                  isActive: true,
                  roomOptions: [{ name: "Full Room", sellingPricePerNight: 12000, capacity: 1 }],
                  rateSlabs: [
                    {
                      fromDate: "2026-12-01",
                      toDate: "2026-12-10",
                      roomOptions: [{ name: "Full Room", sellingPricePerNight: 10000, capacity: 1 }],
                    },
                    {
                      fromDate: "2026-12-11",
                      toDate: "2026-12-20",
                      roomOptions: [{ name: "Full Room", sellingPricePerNight: 15000, capacity: 1 }],
                    },
                  ],
                },
              ],
            }),
          };
        }
        return { ok: true, status: 200, text: JSON.stringify({ data: [] }) };
      },
    } as unknown as Page;

    mockState.page = pageStub;

    const calc = await calculateUmrahLandCost({
      adults: 2,
      children: 2,
      makkahNights: 4,
      madinahNights: 0,
      roomMode: "separate",
      makkahHotelQuery: "Diyar Full Room",
      checkInDate: "2026-12-09", // Dec 09 + Dec 10 (2 * 10,000) + Dec 11 + Dec 12 (2 * 15,000) = 50,000 for 1 room (NOT 4x pax!)
      withTransportVisa: true,
      refresh: true,
    });
    expect(calc.breakdown.visaName).toBe("umrahWithTransport");
    expect(calc.breakdown.visaNetPkr).toBe(200000);
    expect(calc.breakdown.makkahHotel?.totalPkr).toBe(50000);

    // Flights listener uses page.off with exact listener identity (no removeAllListeners)
    await searchLiveFlights({
      origin: "LHE",
      destination: "JED",
      departureDate: "2026-12-15",
    });
    expect(onListeners).toHaveLength(1);
    expect(offListeners).toHaveLength(1);
    expect(offListeners[0]).toBe(onListeners[0]);
  });
});
