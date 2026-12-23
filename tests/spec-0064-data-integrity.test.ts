import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiCallLog: string[] = [];
const mockApiResponses = new Map<string, unknown>();

vi.mock("../src/site/api.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/site/api.js")>();
  return {
    ...actual,
    tfcApiGetJson: vi.fn(async (apiPath: string) => {
      apiCallLog.push(apiPath);
      if (mockApiResponses.has(apiPath)) {
        return mockApiResponses.get(apiPath);
      }
      return { success: true, data: [] };
    }),
  };
});

import { LocalCore, type Core } from "../src/core.js";
import {
  computeInfantRetailPkr,
  isShuttleHotel,
  parseDistanceMeters,
} from "../src/domain/pricing.js";
import {
  AlRamlahVendorSyncPayloadV2Schema,
  buildAlRamlahVendorSyncV2,
  parseMealBoolean,
} from "../src/formatters/alramlah-studio.js";
import { RemoteCore } from "../src/remote.js";
import { startCoordinatorServer, type CoordinatorHandle } from "../src/server.js";
import { isAllowedReadOnlyApiPath } from "../src/site/api.js";
import {
  clearCalculatorCatalogCache,
  fetchCalculatorCatalogs,
} from "../src/site/calculators.js";
import { clearUmrahPackagesCache, normalizeRawPackage } from "../src/site/packages.js";
import {
  resetTfcPacingState,
  waitForTfcPacingSlot,
} from "../src/site/pacing.js";
import { TFC_SELECTORS } from "../src/site/selectors.js";
import { ensureAuthenticated } from "../src/site/session.js";
import {
  clearGroupTicketsCache,
  fetchRawGroupTickets,
  normalizeGroupTicket,
  searchGroupTickets,
} from "../src/site/tickets.js";

const handlesToClose: CoordinatorHandle[] = [];
const tempDirs: string[] = [];

beforeEach(() => {
  apiCallLog.length = 0;
  mockApiResponses.clear();
  clearCalculatorCatalogCache();
  clearGroupTicketsCache();
  clearUmrahPackagesCache();
  resetTfcPacingState();
});

afterEach(async () => {
  while (handlesToClose.length > 0) {
    await handlesToClose.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  resetTfcPacingState();
  delete process.env.TFC_EMAIL;
  delete process.env.TFC_PASSWORD;
  delete process.env.TFC_MCP_HOME;
  delete process.env.TFC_MCP_CREDENTIALS_FILE;
  vi.restoreAllMocks();
});

function createStubCore(overrides?: Partial<Core>): Core {
  return {
    status: async () => ({ ok: true }),
    inventory_summary: async () => ({ totalPackages: 0 }),
    calculator_catalog: async () => ({ hotelsCount: 0 }),
    packages_search: async () => ({ results: [] }),
    packages_compare: async () => ({ packages: [] }),
    package_details: async () => ({}),
    group_tickets_search: async () => ({ results: [] }),
    flights_search: async () => ({ results: [] }),
    umrah_calculator: async () => ({}),
    tour_calculator: async () => ({}),
    package_vs_diy: async () => ({}),
    bookings_list: async () => ({ readOnly: true }),
    format_quote: async () => ({ whatsappQuote: "" }),
    export_alramlah: async () => ({
      schemaVersion: "al-ramlah-vendor-sync/v2.1",
      vendor: "tfctours",
      packages: [],
      tickets: [],
    }),
    exportAlramlah: async () => ({
      schemaVersion: "al-ramlah-vendor-sync/v2.1",
      vendor: "tfctours",
      packages: [],
      tickets: [],
    }),
    push_alramlah: async () => ({ ok: true, status: 200 }),
    ...overrides,
  };
}

describe("Spec 0064 AC-3 — tfctours-mcp v2 Data-Integrity & Contract Upgrade", () => {
  it("covers: MCP-05 — sets ecrm/upsky visa & transport inclusions and uses truthful .some() matrix aggregation", () => {
    const ecrmPkg = normalizeRawPackage({
      _id: "ecrm-001",
      packageName: "Rahimia Economy 15D",
      packageSource: "ecrm",
      days: 15,
      availableRooms: 10,
      internalStatus: "Public",
      flights: [
        {
          airline: "AirSial",
          flightNo: "PF 716",
          depDate: "2027-02-10T00:00:00.000Z",
          depTime: "08:00",
          arrDate: "2027-02-10T00:00:00.000Z",
          arrTime: "12:00",
          sectorFrom: "LHE",
          sectorTo: "JED",
          baggage: "30kg",
          meal: "Meal Included",
        },
        {
          airline: "AirSial",
          flightNo: "PF 717",
          depDate: "2027-02-24T00:00:00.000Z",
          depTime: "14:00",
          arrDate: "2027-02-24T00:00:00.000Z",
          arrTime: "21:00",
          sectorFrom: "JED",
          sectorTo: "LHE",
          baggage: "30kg",
          meal: "Not Included",
        },
      ],
      hotels: [
        {
          name: "EMAAR AL KHAIR GOLDEN HOTEL MAKKAH (500-550 METER)",
          rating: 3,
          nights: 8,
          location: {
            city: "Makkah",
            distance: "",
            mapUrl: "https://maps.app.goo.gl/ecrm-makkah",
          },
        },
        {
          name: "ANWAR AL RAYAN MAKKAH (1200 METER)",
          rating: 3,
          nights: 6,
          location: { city: "Madinah", distance: null, mapUrl: null },
        },
      ],
      transports: [],
      visa: null,
      packageTotals: { shared: 245000, quad: 260000, triple: 280000, double: 315000 },
      rooms: null,
    });

    const upskyViaTfcPkg = normalizeRawPackage({
      _id: "upsky-001",
      packageName: "UpSky Via TFC",
      packageSource: "upsky",
      selectedGroupTicketId: "shared-blk",
      days: 15,
      availableRooms: 12,
      internalStatus: "Public",
      flights: [
        {
          airline: "Saudia",
          flightNo: "SV 735",
          depDate: "2027-03-01T00:00:00.000Z",
          depTime: "11:00",
          arrDate: "2027-03-01T00:00:00.000Z",
          arrTime: "15:00",
          sectorFrom: "LHE",
          sectorTo: "JED",
          baggage: "46kg",
          meal: "Meal Included",
        },
        {
          airline: "Saudia",
          flightNo: "SV 738",
          depDate: "2027-03-15T00:00:00.000Z",
          depTime: "17:00",
          arrDate: "2027-03-15T00:00:00.000Z",
          arrTime: "23:30",
          sectorFrom: "JED",
          sectorTo: "LHE",
          baggage: "46kg",
          meal: "Meal Included",
        },
      ],
      hotels: [
        {
          name: "AL JUHANI AJYAD (800 METER)",
          rating: 4,
          nights: 14,
          location: { city: "Makkah", distance: null, mapUrl: null },
        },
      ],
      transports: [],
      visa: { visaType: "01 PAX", withTransport: true },
      packageTotals: { shared: 270000 },
      rooms: null,
    });

    const sharedLocalFlights = [
      {
        airline: "PIA",
        flightNo: "PK 759",
        depDate: "2027-04-01T00:00:00.000Z",
        depTime: "10:00",
        arrDate: "2027-04-01T00:00:00.000Z",
        arrTime: "14:00",
        sectorFrom: "LHE",
        sectorTo: "JED",
        baggage: "30kg",
        meal: "Yes",
      },
      {
        airline: "PIA",
        flightNo: "PK 760",
        depDate: "2027-04-15T00:00:00.000Z",
        depTime: "16:00",
        arrDate: "2027-04-15T00:00:00.000Z",
        arrTime: "23:00",
        sectorFrom: "JED",
        sectorTo: "LHE",
        baggage: "30kg",
        meal: "Yes",
      },
    ];

    const bareLocalPkg = normalizeRawPackage({
      _id: "local-bare",
      packageName: "Bare Local Room Only",
      packageSource: "local-db",
      selectedGroupTicketId: "shared-local",
      days: 15,
      availableRooms: 5,
      internalStatus: "Public",
      flights: sharedLocalFlights,
      hotels: [
        {
          name: "Plain Hotel",
          rating: 3,
          nights: 14,
          location: { city: "Makkah", distance: "400", mapUrl: null },
        },
      ],
      transports: [],
      visa: null,
      packageTotals: { shared: 120000 },
      rooms: null,
    });

    const includedLocalPkg = normalizeRawPackage({
      _id: "local-inc",
      packageName: "Local With Visa+Transport",
      packageSource: "local-db",
      selectedGroupTicketId: "shared-local",
      days: 15,
      availableRooms: 8,
      internalStatus: "Public",
      flights: sharedLocalFlights,
      hotels: [
        {
          name: "Full Hotel",
          rating: 4,
          nights: 14,
          location: { city: "Makkah", distance: "300", mapUrl: null },
        },
      ],
      transports: [{ route: "JED-MAK-JED", transportType: "Bus" }],
      visa: { visaType: "01 PAX", withTransport: true },
      packageTotals: { shared: 150000 },
      rooms: null,
    });

    expect(ecrmPkg.visaIncluded).toBe(true);
    expect(ecrmPkg.makkahHotel?.distanceMeters).toBe(550);
    expect(ecrmPkg.madinahHotel?.distanceMeters).toBe(1200);
    expect(ecrmPkg.madinahHotel?.isShuttle).toBe(false);

    const payload = buildAlRamlahVendorSyncV2({
      packages: [ecrmPkg, upskyViaTfcPkg, bareLocalPkg, includedLocalPkg],
      groupByFlightMatrix: true,
    });

    const syncedEcrm = payload.packages.find((p) => p.upstreamSource === "ecrm");
    expect(syncedEcrm?.includesVisa).toBe(true);
    expect(syncedEcrm?.includesTransport).toBe(true);
    expect(syncedEcrm?.outboundFlight?.mealIncluded).toBe(true);
    expect(syncedEcrm?.makkahHotel.distanceMeters).toBe(550);
    expect(syncedEcrm?.makkahHotel.googleMapsUrl).toBe(
      "https://maps.app.goo.gl/ecrm-makkah",
    );

    const syncedUpsky = payload.packages.find((p) => p.upstreamSource === "upsky");
    expect(syncedUpsky?.includesVisa).toBe(true);
    expect(syncedUpsky?.includesTransport).toBe(true);
    expect(syncedUpsky?.outboundFlight?.mealIncluded).toBe(true);
    expect(syncedUpsky?.makkahHotel.distanceMeters).toBe(800);

    // Local group combines bare (false/false) + included (true/true) -> .some() gives true/true
    const syncedLocalGroup = payload.packages.find(
      (p) => p.upstreamSource === "local-db",
    );
    expect(syncedLocalGroup?.includesVisa).toBe(true);
    expect(syncedLocalGroup?.includesTransport).toBe(true);

    // Single bare local package stays false/false
    const ungroupedBare = buildAlRamlahVendorSyncV2({
      packages: [bareLocalPkg],
    });
    expect(ungroupedBare.packages[0]?.includesVisa).toBe(false);
    expect(ungroupedBare.packages[0]?.includesTransport).toBe(false);
    expect(payload.portalMeta?.priceBasis).toBe("b2b_net");
  });

  it("covers: MCP-06 — parseMealBoolean accepts 'Meal Included' and explicit negatives", () => {
    expect(parseMealBoolean("Meal Included")).toBe(true);
    expect(parseMealBoolean("  meal   included ")).toBe(true);
    expect(parseMealBoolean("Yes")).toBe(true);
    expect(parseMealBoolean("TRUE")).toBe(true);
    expect(parseMealBoolean("Included")).toBe(true);
    expect(parseMealBoolean("1")).toBe(true);

    expect(parseMealBoolean("No")).toBe(false);
    expect(parseMealBoolean("false")).toBe(false);
    expect(parseMealBoolean("Not Included")).toBe(false);
    expect(parseMealBoolean("  not   included ")).toBe(false);
    expect(parseMealBoolean("none")).toBe(false);
    expect(parseMealBoolean("0")).toBe(false);

    expect(parseMealBoolean("")).toBeNull();
    expect(parseMealBoolean(null)).toBeNull();
    expect(parseMealBoolean("Snack Only")).toBeNull();
  });

  it("covers: MCP-07 & MCP-11 — distance range/typo/name fallback & shuttle drops >=1200m heuristic", () => {
    expect(parseDistanceMeters("(500-550 METER)")).toBe(550);
    expect(parseDistanceMeters("EMAAR AL KHAIR (800 METER)")).toBe(800);
    expect(parseDistanceMeters("ZAD AL BAIT (850 MERTER)")).toBe(850);
    expect(parseDistanceMeters("0.5-0.8 km")).toBe(800);
    expect(parseDistanceMeters("1.2 KM")).toBe(1200);
    expect(parseDistanceMeters("500")).toBe(500);
    expect(parseDistanceMeters("500-600")).toBe(600);
    expect(parseDistanceMeters("Hotel 24 Royal Makkah")).toBeNull();
    expect(parseDistanceMeters("5 Star Makkah")).toBeNull();

    // Walking 1200m hotel is NOT auto-flagged as shuttle
    expect(isShuttleHotel("ANWAR AL RAYAN MAKKAH (1200 METER)", 1200)).toBe(false);
    expect(isShuttleHotel("Kiswah Tower Hotel (shuttle service)", 1000)).toBe(true);

    const calcPayload = buildAlRamlahVendorSyncV2({
      calculatorCatalog: {
        hotels: [
          {
            _id: "h-ecrm-1",
            hotelName: "ANWAR AL RAYAN MAKKAH (1200 METER)",
            city: "Makkah",
            distance: "",
            rating: 3,
            mapUrl: "https://maps.app.goo.gl/anwar-rayan",
            isActive: true,
            roomOptions: [{ name: "Sharing", sellingPricePerNight: 3500, capacity: 1 }],
          },
          {
            _id: "h-range-1",
            hotelName: "ZAD AL BAIT (500-550 MERTER)",
            city: "Madinah",
            distance: null,
            rating: 4,
            location: { mapUrl: "https://maps.app.goo.gl/zad-al-bait" },
            isActive: true,
            roomOptions: [{ name: "Sharing", sellingPricePerNight: 4200, capacity: 1 }],
          },
          {
            _id: "h-bad-url",
            hotelName: "BAD URL HOTEL (400 METER)",
            city: "Makkah",
            distance: null,
            rating: 3,
            mapUrl: "not-a-url",
            isActive: true,
            roomOptions: [{ name: "Sharing", sellingPricePerNight: 3000, capacity: 1 }],
          },
        ],
      },
    });
    const hotels = calcPayload.calculatorCatalog?.hotels ?? [];
    expect(hotels[0]).toMatchObject({
      distanceMeters: 1200,
      isShuttle: false,
      googleMapsUrl: "https://maps.app.goo.gl/anwar-rayan",
    });
    expect(hotels[1]).toMatchObject({
      distanceMeters: 550,
      isShuttle: false,
      googleMapsUrl: "https://maps.app.goo.gl/zad-al-bait",
    });
    expect(hotels[2]?.distanceMeters).toBe(400);
    expect(hotels[2]?.googleMapsUrl).toBeUndefined();
  });

  it("covers: MCP-11 — getMargin matches both 'percent' and 'percentage'", async () => {
    const baseUnified = {
      id: 700,
      source: "mct",
      isOwnGroup: false,
      sector: "LHE-JED-LHE",
      type: "UMRAH",
      available_no_of_pax: 6,
      price: 100000,
      sale_price: 100000,
      childPrice: 80000,
      infantPrice: 30000,
      dept_date: "2027-02-10",
      arv_date: "2027-02-25",
      details: [],
      airline: { airline_name: "Saudia", short_name: "SV" },
    };

    const percentMargin = normalizeGroupTicket(baseUnified, {
      value: 5,
      type: "percent",
    });
    expect(percentMargin.adultNetPkr).toBe(105000);
    expect(percentMargin.childNetPkr).toBe(84000);

    const percentageMargin = normalizeGroupTicket(baseUnified, {
      value: 5,
      type: "percentage",
    });
    expect(percentageMargin.adultNetPkr).toBe(105000);

    mockApiResponses.set("/api/sector/getUnifiedGroups", {
      data: [baseUnified],
    });
    mockApiResponses.set("/api/group-ticketing", { data: [] });
    mockApiResponses.set("/api/sector/getMargin", {
      success: true,
      data: { value: 5, type: "percent" },
    });

    const fetched = await fetchRawGroupTickets(true);
    expect(fetched.portalMargin).toEqual({ value: 5, type: "percentage" });
  });

  it("covers: MCP-12 — searchGroupTickets drops expired and inverted tickets, calculators quarantine bad rows, and Umrah sync skips /api/tour-visa-rates", async () => {
    mockApiResponses.set("/api/group-ticketing", { data: [] });
    mockApiResponses.set("/api/sector/getMargin", {
      data: { value: 0, type: "amount" },
    });
    mockApiResponses.set("/api/sector/getUnifiedGroups", {
      data: [
        {
          id: 1,
          source: "mct",
          isOwnGroup: false,
          internalStatus: "Public",
          showSeat: true,
          sector: "LHE-JED-LHE",
          type: "UMRAH",
          available_no_of_pax: 5,
          price: 170000,
          sale_price: 170000,
          dept_date: "2026-12-20", // Expired vs 2026-12-21
          arv_date: "2027-01-04",
          details: [],
          airline: { airline_name: "Saudia", short_name: "SV" },
        },
        {
          id: 2,
          source: "upsky",
          isOwnGroup: false,
          internalStatus: "Public",
          showSeat: true,
          sector: "LHE-JED-LHE",
          type: "UMRAH",
          available_no_of_pax: 5,
          price: 165000,
          sale_price: 165000,
          dept_date: "2027-01-15",
          arv_date: "2027-01-02", // Corrupt inverted returnDate < outboundDate
          details: [],
          airline: { airline_name: "Saudia", short_name: "SV" },
        },
        {
          id: 3,
          source: "mct",
          isOwnGroup: false,
          internalStatus: "Public",
          showSeat: true,
          sector: "LHE-JED-LHE",
          type: "UMRAH",
          available_no_of_pax: 8,
          price: 185000,
          sale_price: 185000,
          dept_date: "2026-12-21", // Valid: equals todayPKT
          arv_date: "2027-01-05",
          details: [],
          airline: { airline_name: "Saudia", short_name: "SV" },
        },
      ],
    });

    const searchRes = await searchGroupTickets({
      category: "UMRAH",
      todayPkt: "2026-12-21",
      refresh: true,
    });
    expect(searchRes.results.map((r) => r.id)).toEqual(["mct:3"]);
    expect(searchRes.nearMisses).toEqual([]);

    // Calculator per-row safeParse quarantine (1 bad row must NOT crash catalog)
    apiCallLog.length = 0;
    mockApiResponses.set("/api/hotels/all", {
      data: [
        { _id: "ok-h", hotelName: "Good Hotel (400 M)", city: "Makkah", rating: 4, isActive: true },
        { _id: "bad-h", rating: "NOT_A_NUMBER" },
      ],
    });
    mockApiResponses.set("/api/ummrah-visa", [
      { _id: "ok-v", visaName: "umrahWithTransport", adultVisaSelling: 48000 },
      { _id: "bad-v", adultVisaSelling: "BAD" },
    ]);
    mockApiResponses.set("/api/transport-route-rates", {
      data: [
        { _id: "ok-t", selectTransport: "Car", route: "JED-MAK", sellingRate: 25000, status: "active" },
        { _id: "bad-t", sellingRate: "BAD" },
      ],
    });
    mockApiResponses.set("/api/tour-visa-rates", {
      data: [
        { _id: "ok-tv", visaTitle: "Dubai 30 Days", country: "UAE", adultSellingPrice: 32000 },
      ],
    });

    const calcCatalog = await fetchCalculatorCatalogs(true);
    expect(calcCatalog.hotels).toHaveLength(1);
    expect(calcCatalog.umrahVisas).toHaveLength(1);
    expect(calcCatalog.transports).toHaveLength(1);
    expect(calcCatalog.tourVisas).toHaveLength(1);
    expect(calcCatalog.quarantinedCounts).toEqual({
      hotels: 1,
      umrahVisas: 1,
      transports: 1,
      tourVisas: 0,
    });

    // Umrah sync (exportAlramlah) MUST NOT fetch /api/tour-visa-rates
    apiCallLog.length = 0;
    clearCalculatorCatalogCache();
    mockApiResponses.set("/api/umrahpackages/", { data: [] });
    const exported = (await new LocalCore().exportAlramlah({
      includeCalculatorCatalog: true,
      includeTickets: false,
      refresh: true,
    })) as { calculatorCatalog?: { hotels?: unknown[]; visas?: unknown[]; transports?: unknown[] } };
    expect(apiCallLog).not.toContain("/api/tour-visa-rates");
    expect(exported.calculatorCatalog?.hotels).toHaveLength(1);
    expect(exported.calculatorCatalog?.visas).toHaveLength(1);
    expect(exported.calculatorCatalog?.transports).toHaveLength(1);

    // /api/umrahpackages/:id MUST stay strictly blocked (audit-log safety)
    expect(isAllowedReadOnlyApiPath("/api/umrahpackages/not-an-id")).toBe(false);
    expect(isAllowedReadOnlyApiPath("/api/umrahpackages/6af6ec1a210aade75725b999")).toBe(false);
    expect(isAllowedReadOnlyApiPath("/api/umrahpackages/")).toBe(true);
  });

  it("covers: unified exportAlramlah RPC alias alongside legacy export_alramlah", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "tfc-alias-"));
    tempDirs.push(tmp);
    const tokenFile = join(tmp, "token");

    const owner = await startCoordinatorServer(
      createStubCore({
        export_alramlah: async (args) => ({
          schemaVersion: "al-ramlah-vendor-sync/v2.1",
          vendor: "tfctours",
          echoIncludeTickets: args.includeTickets ?? false,
        }),
        exportAlramlah: async (args) => ({
          schemaVersion: "al-ramlah-vendor-sync/v2.1",
          vendor: "tfctours",
          echoIncludeTickets: args.includeTickets ?? false,
        }),
      }),
      { port: 0, tokenFile },
    );
    handlesToClose.push(owner);

    const remote = new RemoteCore(owner.port, tokenFile, 5_000);
    const viaCamel = await remote.exportAlramlah({ includeTickets: true });
    const viaSnake = await remote.export_alramlah({ includeTickets: true });
    expect(viaCamel).toEqual(viaSnake);
    expect(viaCamel).toEqual({
      schemaVersion: "al-ramlah-vendor-sync/v2.1",
      vendor: "tfctours",
      echoIncludeTickets: true,
    });
  });

  it("covers: session.ts waits for pacing slot right before browser login submit", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "tfc-login-pace-"));
    tempDirs.push(tmp);
    const credFile = join(tmp, ".env");
    process.env.TFC_MCP_HOME = tmp;
    process.env.TFC_MCP_CREDENTIALS_FILE = credFile;
    writeFileSync(
      credFile,
      "TFC_EMAIL=agent@example.com\nTFC_PASSWORD=test-secret-password\n",
      "utf8",
    );

    const order: string[] = [];
    let currentUrl = "https://groups.tfctours.com/auth/login";
    let clockMs = 1_000_000;
    const pageStub = {
      url: () => currentUrl,
      content: async () => "<html><body>Login</body></html>",
      waitForLoadState: async () => undefined,
      waitForTimeout: async () => undefined,
      waitForURL: async () => {
        currentUrl = "https://groups.tfctours.com/dashboard";
      },
      locator: (selector: string) => ({
        first: () => ({
          isVisible: async () => {
            if (selector === TFC_SELECTORS.login.captchaOr2fa) return false;
            if (selector === 'a[href*="/auth/login"]') {
              return currentUrl.includes("/auth/login");
            }
            return true;
          },
          isChecked: async () => true,
          fill: async () => {
            order.push("fill");
          },
          check: async () => undefined,
          click: async () => {
            order.push("click");
            currentUrl = "https://groups.tfctours.com/dashboard";
          },
        }),
      }),
    } as unknown as Page;

    const pacingOpts = {
      cooldownFilePath: join(tmp, "cooldown.json"),
      nowFn: () => clockMs,
      sleepFn: async (ms: number) => {
        order.push(`pace:${ms}`);
        clockMs += ms;
      },
      randomFn: () => 0,
    };

    // Prime an earlier slot so submit-time pacing visibly waits before click()
    await waitForTfcPacingSlot(pacingOpts);
    order.length = 0;

    const auth = await ensureAuthenticated(pageStub, pacingOpts);
    expect(auth.signedIn).toBe(true);
    expect(order).toEqual(["fill", "fill", "pace:4000", "click"]);
  });

  it("covers: unified infant markup & local v2 Zod schema parity", () => {
    expect(computeInfantRetailPkr(35000, {})).toBe(35000);
    expect(computeInfantRetailPkr(35000, { markupPkr: 0, markupPercent: 0 })).toBe(35000);
    expect(computeInfantRetailPkr(35000, { markupPkr: 5000 })).toBe(37500);
    expect(computeInfantRetailPkr(35000, { markupPkr: 20000 })).toBe(40000);
    expect(computeInfantRetailPkr(35000, { markupPercent: 5 })).toBe(37500);
    expect(computeInfantRetailPkr(100000, { markupPercent: 5 })).toBe(105000);
    expect(computeInfantRetailPkr(null, { markupPkr: 5000 })).toBeNull();
    expect(computeInfantRetailPkr(0, { markupPkr: 5000 })).toBeNull();

    const richV2Payload = {
      schemaVersion: "al-ramlah-vendor-sync/v2.1" as const,
      vendor: "tfctours" as const,
      exportedAtIso: "2026-12-21T15:00:00.000Z",
      portalMeta: {
        priceBasis: "b2b_net" as const,
        commissionAppliedPkr: 0,
      },
      packages: [
        {
          vendorExternalRef: "tfc:rich-1",
          flightGroupKey: "tfc:flight:rich-1",
          upstreamSource: "ecrm",
          packageMode: "with_flight" as const,
          title: "15 Days Rich Umrah",
          durationDays: 15,
          makkahNights: 9,
          madinahNights: 5,
          gatewayCode: "LHE",
          arrivalAirportCode: "JED",
          returnAirportCode: "MED",
          sectorSummary: "LHE-JED-MED-LHE",
          airlineName: "Saudia",
          airlineIataCode: "SV",
          outboundFlight: {
            flightNumber: "SV 735",
            departureDate: "2027-02-01",
            departureTime: "11:00",
            arrivalTime: "15:00",
            arrivesNextDay: false,
            baggage: "46kg",
            mealIncluded: true,
            isDirect: true,
          },
          returnFlight: {
            flightNumber: "SV 722",
            departureDate: "2027-02-15",
            departureTime: "22:00",
            arrivalTime: "05:30",
            arrivesNextDay: true,
            baggage: "46kg",
          },
          seatsAvailable: 14,
          makkahHotel: {
            name: "Emaar Grand",
            stars: 4,
            distanceMeters: 650,
            isShuttle: false,
            road: "Ibrahim Khalil",
            orSimilar: true,
            googleMapsUrl: "https://maps.app.goo.gl/emaar",
            latitude: 21.4167,
            longitude: 39.8262,
            vendorHotelRef: "tfc-hotel:emaar",
          },
          madinahHotel: null,
          stays: [
            {
              leg: 1,
              city: "makkah" as const,
              hotelName: "Emaar Grand",
              stars: 4,
              distanceMeters: 650,
              isShuttle: false,
              orSimilar: true,
              nights: 5,
            },
            {
              leg: 2,
              city: "madinah" as const,
              hotelName: "Diyar Safa",
              nights: 5,
            },
            {
              leg: 3,
              city: "makkah" as const,
              hotelName: "Emaar Grand",
              nights: 4,
            },
          ],
          includesVisa: true,
          includesTransport: true,
          includesZiyarat: true,
          giftedInclusions: ["Makkah Ziyarat"],
          trueNetPkr: {
            sharing: 280000,
            quint: null,
            quad: 295000,
            triple: null,
            double: null,
            childWithoutBed: null,
            infant: 72000,
          },
        },
      ],
      tickets: [],
      calculatorCatalog: {
        hotels: [
          {
            vendorHotelRef: "tfc-hotel:emaar",
            name: "Emaar Grand",
            city: "makkah" as const,
            stars: 4,
            distanceMeters: 650,
            isShuttle: false,
            road: "Ibrahim Khalil",
            orSimilar: false,
            googleMapsUrl: "https://maps.app.goo.gl/emaar",
            latitude: 21.4167,
            longitude: 39.8262,
            images: ["https://cdn.example.com/emaar-1.jpg"],
          },
        ],
      },
      reconciliation: {
        activePackageRefs: ["tfc:rich-1"],
        activeTicketRefs: [],
        scopeComplete: true,
        reconcileWithFlight: true,
      },
    };

    expect(AlRamlahVendorSyncPayloadV2Schema.safeParse(richV2Payload).success).toBe(true);
    expect(
      AlRamlahVendorSyncPayloadV2Schema.safeParse({
        ...richV2Payload,
        packages: [{ ...richV2Payload.packages[0]!, airlineIataCode: "SAUD" }],
      }).success,
    ).toBe(false);
    expect(
      AlRamlahVendorSyncPayloadV2Schema.safeParse({
        ...richV2Payload,
        packages: [
          {
            ...richV2Payload.packages[0]!,
            makkahHotel: {
              ...richV2Payload.packages[0]!.makkahHotel,
              name: "H".repeat(161),
            },
          },
        ],
      }).success,
    ).toBe(false);
  });
});
