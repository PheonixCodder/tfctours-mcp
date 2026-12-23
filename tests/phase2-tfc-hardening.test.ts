import { createServer, type Socket } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Core } from "../src/core.js";
import {
  normalizeAirlineName,
  normalizeAirportCode,
  resolveAirlineIataCode,
} from "../src/domain/aliases.js";
import {
  computeFamilyPricing,
  normalizeTfcNetPkr,
  parseSingleBaggageKg,
} from "../src/domain/pricing.js";
import {
  AlRamlahVendorSyncPayloadV2Schema,
  buildAlRamlahVendorSyncV2,
  validateAlRamlahSyncUrl,
} from "../src/formatters/alramlah-studio.js";
import {
  formatAlRamlahTicketWhatsAppQuote,
  formatAlRamlahWhatsAppQuote,
  stripSupplierBranding,
  stripSupplierBrandingToEmpty,
} from "../src/formatters/whatsapp-quote.js";
import { TaskTracker } from "../src/patience.js";
import { formatPktTimestamp, getPktTodayIso } from "../src/platform.js";
import { RemoteCore } from "../src/remote.js";
import { dispatchCliCommand } from "../src/cli.js";
import { startCoordinatorServer, type CoordinatorHandle } from "../src/server.js";
import {
  isPerPersonRoomOption,
  normalizeWholeRoomNightlyPkr,
} from "../src/site/calculators.js";
import {
  TfcCooldownError,
  detectTfcChallengeBody,
  isTfcCircuitBreakerStatus,
  resetTfcPacingState,
  waitForTfcPacingSlot,
} from "../src/site/pacing.js";
import {
  isPublicUmrahPackage,
  normalizeRawPackage,
} from "../src/site/packages.js";
import {
  normalizeGroupTicket,
  normalizeOwnGroupTicket,
  parseDirectionalBaggageKg,
  resolvePublicGroupTickets,
} from "../src/site/tickets.js";

const cleanupHandles: CoordinatorHandle[] = [];
const cleanupDirs: string[] = [];

afterEach(async () => {
  while (cleanupHandles.length > 0) {
    await cleanupHandles.pop()?.close();
  }
  while (cleanupDirs.length > 0) {
    const d = cleanupDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
  resetTfcPacingState();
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

describe("Phase 2 TFC Hardening (Spec 0047: E-103 through E-123)", () => {
  it("covers: E-103 — joins selectedGroupTicketId to live /api/group-ticketing seats eliminating +114 phantom seats", () => {
    const rawUmrah = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-113-api-umrahpackages.json", "utf8"),
    ) as { data: Parameters<typeof normalizeRawPackage>[0][] };
    const rawOwn = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-111-api-group-ticketing.json", "utf8"),
    ) as { data: Parameters<typeof normalizeOwnGroupTicket>[0][] };

    const ownSeatMap = new Map<string, number>();
    for (const og of rawOwn.data) {
      ownSeatMap.set(og._id, og.totalSeatsAfterPartial ?? og.totalSeats);
    }

    const normalized = rawUmrah.data.map((pkg) =>
      normalizeRawPackage(pkg, {}, undefined, undefined, undefined, ownSeatMap),
    );
    const payload = buildAlRamlahVendorSyncV2({
      packages: normalized,
      tickets: [],
      ownTicketSeatsById: ownSeatMap,
      groupByFlightMatrix: false,
    });

    const totalPhantomRemoved = payload.packages.reduce((sum, synced, idx) => {
      const rawAvailable = rawUmrah.data[idx]?.availableRooms ?? 0;
      return sum + Math.max(0, rawAvailable - synced.seatsAvailable);
    }, 0);
    expect(totalPhantomRemoved).toBe(114);

    // Zero availableRooms clamps seatsAvailable to 0 even when backing ticket has seats
    const zeroRoomPkg = normalizeRawPackage(
      {
        ...rawUmrah.data[0]!,
        _id: "zero-room-pkg",
        availableRooms: 0,
        selectedGroupTicketId: rawUmrah.data[0]!.selectedGroupTicketId,
      },
      {},
      undefined,
      undefined,
      undefined,
      ownSeatMap,
    );
    const zeroSynced = buildAlRamlahVendorSyncV2({
      packages: [zeroRoomPkg],
      ownTicketSeatsById: ownSeatMap,
    });
    expect(zeroSynced.packages[0]?.seatsAvailable).toBe(0);
  });

  it("covers: E-104 — applies amount and percentage /api/sector/getMargin to non-own unified tickets only", () => {
    const rawUnified = {
      id: 991,
      source: "mct",
      isOwnGroup: false,
      sector: "LHE-JED-LHE",
      type: "UMRAH",
      available_no_of_pax: 6,
      price: 180000,
      sale_price: 180000,
      childPrice: 150000,
      infantPrice: 40000,
      baggage: "30+7",
      meal: "Yes",
      dept_date: "2026-12-10",
      arv_date: "2026-12-25",
      details: [],
      airline: { airline_name: "Saudia", short_name: "SV" },
    };

    const flatTicket = normalizeGroupTicket(rawUnified, { value: 1000, type: "amount" });
    expect(flatTicket.adultNetPkr).toBe(181000);
    expect(flatTicket.childNetPkr).toBe(151000);
    expect(flatTicket.infantNetPkr).toBe(40000);

    const pctTicket = normalizeGroupTicket(rawUnified, { value: 5, type: "percentage" });
    expect(pctTicket.adultNetPkr).toBe(189000);
    expect(pctTicket.childNetPkr).toBe(157500);

    const zeroChild = normalizeGroupTicket(
      { ...rawUnified, childPrice: 0 },
      { value: 1000, type: "amount" },
    );
    expect(zeroChild.childNetPkr).toBeNull();
  });

  it("covers: E-105 & E-110 & E-111 — excludes Private tickets/packages, deduplicates own+PNR siblings, coalesces metadata", () => {
    const rawOwn = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-111-api-group-ticketing.json", "utf8"),
    ) as { data: Parameters<typeof normalizeOwnGroupTicket>[0][] };
    const rawUnified = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-132-api-sector-getUnifiedGroups.json", "utf8"),
    ) as { data: Parameters<typeof normalizeGroupTicket>[0][] };

    const { publicOwnGroups, dedupedUnifiedGroups } = resolvePublicGroupTickets(
      rawUnified.data,
      rawOwn.data,
    );
    // All 21 live own groups have internalStatus: "Private" & showSeat: false -> 0 exported publicly
    expect(publicOwnGroups).toHaveLength(0);
    // 315 unified minus 25 identical-PNR mct/al-haider duplicates = 290
    expect(dedupedUnifiedGroups).toHaveLength(290);

    // Coalescing preserves higher-seat row while filling missing baggage/meal from sibling
    const dedupCheck = resolvePublicGroupTickets(
      [
        {
          id: 1,
          source: "mct",
          isOwnGroup: false,
          showSeat: true,
          sector: "ISB-MCT-JED",
          sectorKey: "ISB-MCT-JED",
          type: "KSA ONEWAY",
          available_no_of_pax: 1,
          price: 95000,
          sale_price: 95000,
          childPrice: 0,
          infantPrice: 0,
          baggage: "20+5 20+5",
          meal: "Yes",
          pnr: "DUPPNR1",
          dept_date: "2026-12-04",
          arv_date: null,
          details: [],
          airline: { airline_name: "SalamAir", short_name: "OV" },
        },
        {
          id: 2,
          source: "al-haider",
          isOwnGroup: false,
          showSeat: true,
          sector: "ISB-MCT-JED",
          sectorKey: "ISB-MCT-JED",
          type: "KSA ONEWAY",
          available_no_of_pax: 3,
          price: 95000,
          sale_price: 95000,
          childPrice: 0,
          infantPrice: 0,
          baggage: null,
          meal: null,
          pnr: "DUPPNR1",
          dept_date: "2026-12-04",
          arv_date: null,
          details: [
            {
              flight_no: "OV-564",
              dep_date: "2026-12-04",
              origin: "Islamabad",
              destination: "Muscat",
              baggage: "20+5",
              meal: "No",
            },
          ],
          airline: { airline_name: "SalamAir", short_name: "OV" },
        },
      ],
      [],
    );
    expect(dedupCheck.dedupedUnifiedGroups).toHaveLength(1);
    expect(dedupCheck.dedupedUnifiedGroups[0]?.available_no_of_pax).toBe(3);
    expect(dedupCheck.dedupedUnifiedGroups[0]?.baggage).toBe("20+5 20+5");
    expect(dedupCheck.dedupedUnifiedGroups[0]?.meal).toBe("Yes");

    // E-111: Private Umrah packages filtered cleanly
    expect(isPublicUmrahPackage({ internalStatus: "Public" })).toBe(true);
    expect(isPublicUmrahPackage({ internalStatus: "Private" })).toBe(false);
    expect(isPublicUmrahPackage({ internalStatus: "Draft" })).toBe(false);
  });

  it("covers: E-106 — non-colliding flightGroupKey (TFC 820 vs 821) and every() inclusion aggregation", () => {
    const rawUmrah = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-113-api-umrahpackages.json", "utf8"),
    ) as { data: Parameters<typeof normalizeRawPackage>[0][] };
    const pkgs = rawUmrah.data.map((r) => normalizeRawPackage(r));
    const grouped = buildAlRamlahVendorSyncV2({
      packages: pkgs,
      groupByFlightMatrix: true,
    });
    // 20 true distinct groups (TFC 820 and TFC 821 no longer collide!) across 27 total hotel options
    expect(grouped.packages).toHaveLength(20);
    const tfc820and821 = grouped.packages.filter(
      (p) => p.gatewayCode === "LHE" && p.outboundFlight?.departureDate === "2026-12-03" && p.outboundFlight?.flightNumber === "9P 586",
    );
    expect(tfc820and821).toHaveLength(2);
    expect(tfc820and821.map((g) => g.hotelOptions?.length ?? 0).sort()).toEqual([1, 2]);

    // Spec 0064 (MCP-05): group.some() preserves inclusion when at least one option carries it
    const optWith = normalizeRawPackage({
      ...rawUmrah.data[0]!,
      _id: "inc-with",
      packageName: "Inc With",
      selectedGroupTicketId: "shared-block-1",
      transports: [{ route: "JED-MAK-JED", transportType: "Bus" }],
      visa: { visaType: "01 PAX", withTransport: true },
    });
    const optWithout = normalizeRawPackage({
      ...rawUmrah.data[0]!,
      _id: "inc-without",
      packageName: "Inc Without",
      selectedGroupTicketId: "shared-block-1",
      transports: [],
      visa: null,
    });
    const mixedGroup = buildAlRamlahVendorSyncV2({
      packages: [optWith, optWithout],
      groupByFlightMatrix: true,
    });
    expect(mixedGroup.packages[0]?.includesVisa).toBe(true);
    expect(mixedGroup.packages[0]?.includesTransport).toBe(true);
  });

  it("covers: E-107 & E-114 — RT guard, per-row schema isolation, airport aliases & caps", () => {
    // Missing returnDate on RT ticket is downgraded in tickets.ts and dropped in v2 if force-crafted
    const brokenRt = normalizeGroupTicket(
      {
        id: 777,
        source: "mct",
        isOwnGroup: false,
        sector: "LHE-JED-LHE",
        type: "UMRAH",
        available_no_of_pax: 4,
        price: 185000,
        sale_price: 185000,
        dept_date: "2026-12-20",
        arv_date: null,
        details: [],
        airline: { airline_name: "Saudia", short_name: "SV" },
      },
      0,
    );
    expect(brokenRt.isRoundTrip).toBe(false);
    expect(brokenRt.returnDate).toBeNull();

    const impossibleTicket = {
      ...brokenRt,
      id: "mct:bad-rt",
      isRoundTrip: true,
      returnDate: null,
    };
    const invalidDateTicket = {
      ...brokenRt,
      id: "mct:bad-date",
      departureDate: "2026-02-30",
      isRoundTrip: false,
      returnDate: null,
    };
    const validTicket = {
      ...brokenRt,
      id: "mct:good-ow",
      isRoundTrip: false,
      returnDate: null,
      seatsAvailable: 9999,
      sector: "LHE-JED",
    };

    const synced = buildAlRamlahVendorSyncV2({
      tickets: [impossibleTicket, invalidDateTicket, validTicket],
    });
    expect(synced.tickets).toHaveLength(1);
    expect(synced.tickets[0]?.vendorExternalRef).toBe("tfc-tix:mct:good-ow");
    expect(synced.tickets[0]?.seatsAvailable).toBe(2000);

    expect(normalizeAirportCode("Dera Ghazi Khan")).toBe("DGK");
    expect(normalizeAirportCode("Rahim Yar Khan")).toBe("RYK");
    expect(normalizeAirportCode("Bahawalpur")).toBe("BWP");
    expect(normalizeAirportCode("Istanbul")).toBe("IST");
    expect(resolveAirlineIataCode("PIA", "PIA759")).toBe("PK");
    expect(resolveAirlineIataCode(null, "9P586")).toBe("9P");
    expect(normalizeAirlineName("Turkish Airlines")).toBe("Turkish Airlines");
    expect(AlRamlahVendorSyncPayloadV2Schema.safeParse({
      schemaVersion: "al-ramlah-vendor-sync/v2.1",
      vendor: "tfctours",
      exportedAtIso: "2026-12-09T10:00:00.000Z",
      packages: [],
      tickets: [],
    }).success).toBe(true);
    expect(AlRamlahVendorSyncPayloadV2Schema.safeParse({
      schemaVersion: "al-ramlah-vendor-sync/v2.1",
      vendor: "jinnah",
      exportedAtIso: "2026-12-09T10:00:00.000Z",
      packages: [],
      tickets: [],
    }).success).toBe(false);
    expect(validateAlRamlahSyncUrl("http://[::1]:3000/api/admin/vendor-sync").hostname).toBe("[::1]");
  });

  it("covers: E-108 & E-113 & E-120 — rateSlabs precedence in PKT, <500 guard, tiered whole-room math & hotel cleaning", () => {
    const rawHotels = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-175-api-hotels-all.json", "utf8"),
    ) as {
      data: NonNullable<
        Parameters<typeof buildAlRamlahVendorSyncV2>[0]["calculatorCatalog"]
      >["hotels"];
    };

    // 2026-12-10T20:00:00Z = 2026-12-11 01:00:00 PKT -> crosses into peak Dec 11 slab in Asia/Karachi!
    expect(getPktTodayIso(new Date("2026-12-10T20:00:00.000Z"))).toBe("2026-12-11");

    const dec09Payload = buildAlRamlahVendorSyncV2({
      exportedAtIso: "2026-12-09T12:00:00.000Z",
      calculatorCatalog: { hotels: rawHotels.data },
    });
    const ruaDec09 = dec09Payload.calculatorCatalog?.hotels?.find((h) => /Rua Fakhama/i.test(h.name));
    expect(ruaDec09?.sharingNetNightlyPkr).toBe(6391);
    expect(ruaDec09?.privateRoomNetNightlyPkr).toBe(31570);
    expect(ruaDec09?.stars).toBeNull(); // Anomalous 2★ on 200m Markazia nulled cleanly
    expect(ruaDec09?.name).toBe("Rua Fakhama");

    const nazeel = dec09Payload.calculatorCatalog?.hotels?.find((h) => /Nazeel/i.test(h.name));
    expect(nazeel?.privateRoomNetNightlyPkr).toBe(11552); // 5776 Double * 2

    // Synthetic PKR 19 SAR anomaly in slab/options must be ignored
    const anomalyCatalog = buildAlRamlahVendorSyncV2({
      exportedAtIso: "2026-12-09T12:00:00.000Z",
      calculatorCatalog: {
        hotels: [
          {
            _id: "h-anom",
            hotelName: "SAR 19 Hotel MAKKAH",
            city: "Makkah",
            distance: 500,
            rating: 4,
            isActive: true,
            roomOptions: [{ name: "Sharing", sellingPricePerNight: 19, capacity: 1 }],
            rateSlabs: [
              {
                fromDate: "2026-12-01",
                toDate: "2026-12-20",
                roomOptions: [
                  { name: "Sharing", sellingPricePerNight: 3200, capacity: 1 },
                  { name: "Full Room", sellingPricePerNight: 14745, capacity: 1 },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(anomalyCatalog.calculatorCatalog?.hotels?.[0]).toMatchObject({
      name: "SAR 19 Hotel",
      sharingNetNightlyPkr: 3200,
      privateRoomNetNightlyPkr: 14745,
    });
    expect(
      isPerPersonRoomOption({ name: "Full Room", capacity: 1 }),
    ).toBe(false);
    expect(
      normalizeWholeRoomNightlyPkr(
        [
          { name: "Double", sellingPricePerNight: 5776, capacity: 2 },
          { name: "Quad", sellingPricePerNight: 2888, capacity: 4 },
        ],
        { name: "Double", sellingPricePerNight: 5776, capacity: 2 },
      ),
    ).toBe(11552);
  });

  it("covers: E-109 — empirical al-haider details[] & mct '1' baggage/meal + 2PC X 23 + 23+23+7 parsing", () => {
    expect(parseSingleBaggageKg("23+23+7")).toBe(46);
    expect(parseSingleBaggageKg("2PC X 23")).toBe(46);
    expect(parseSingleBaggageKg("1")).toBeNull();
    expect(parseDirectionalBaggageKg("1PC X 23 / 2PC X 23")).toEqual({
      outboundKg: 23,
      returnKg: 46,
    });

    const rawUnified = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-132-api-sector-getUnifiedGroups.json", "utf8"),
    ) as { data: Parameters<typeof normalizeGroupTicket>[0][] };

    const alHaider = rawUnified.data
      .filter((u) => u.source === "al-haider")
      .map((u) => normalizeGroupTicket(u, 1000));
    expect(alHaider).toHaveLength(66);
    expect(alHaider.every((t) => t.outboundBaggageKg !== null && t.baggage !== null)).toBe(true);
    expect(alHaider.filter((t) => t.mealIncluded)).toHaveLength(14);

    const mctDigitOne = rawUnified.data
      .filter((u) => u.source === "mct" && u.baggage?.trim() === "1")
      .map((u) => normalizeGroupTicket(u, 1000));
    expect(mctDigitOne).toHaveLength(12);
    expect(mctDigitOne.every((t) => t.outboundBaggageKg === 23 && t.returnBaggageKg === 46)).toBe(true);
  });

  it("covers: E-112 & E-118 & E-119 & E-134 — rooms.* child/infant fallback, incentive guard, Mak-Med-Mak, and 4-leg routing", () => {
    const pkg = normalizeRawPackage({
      _id: "pkg-4leg",
      packageName: "TFC 4-Leg",
      packageSource: "local-db",
      days: 19,
      availableRooms: 12,
      internalStatus: "Public",
      flights: [
        { airline: "Emirates", flightNo: "EK 623", depDate: "2026-12-04", depTime: "03:00", sectorFrom: "LHE", sectorTo: "DXB", baggage: "30kg", meal: "Yes" },
        { airline: "Emirates", flightNo: "EK 803", depDate: "2026-12-04", depTime: "10:00", sectorFrom: "DXB", sectorTo: "JED", baggage: "30kg", meal: "Yes" },
        { airline: "Emirates", flightNo: "EK 804", depDate: "2026-12-23", depTime: "18:00", sectorFrom: "MED", sectorTo: "DXB", baggage: "30kg", meal: "Yes" },
        { airline: "Emirates", flightNo: "EK 624", depDate: "2026-12-24", depTime: "02:00", sectorFrom: "DXB", sectorTo: "LHE", baggage: "30kg", meal: "Yes" },
      ],
      hotels: [
        { name: "Makkah Hotel One", rating: 4, checkIn: "2026-12-04", checkOut: "2026-12-10", location: { city: "Mecca", distance: "300" } },
        { name: "Dar Al Makkah", rating: 4, checkIn: "2026-12-10", checkOut: "2026-12-18", nights: 8, location: { city: "Madinah", distance: "250" } },
        { name: "Makkah Hotel Two", rating: 3, checkIn: "2026-12-18", checkOut: "2026-12-23", nights: 5, location: { city: "Mecca", distance: "600" } },
      ],
      transports: [{ route: "JED-MAK-MED", transportType: "Bus" }],
      visa: { visaType: "01 PAX", withTransport: true },
      packageTotals: {
        shared: 300000,
        triple: 0,
        childWithoutBed: 0,
        infant: 0,
        incentive: 5000,
      },
      rooms: {
        triple: 340000,
        childWithoutPackage: 195000,
        InfantWithoutPackage: 45000,
      },
    });

    expect(pkg.landingAirport).toBe("JED");
    expect(pkg.returnDate).toBe("2026-12-23"); // Uses ksaReturnLeg (MED->DXB), not +1d DXB->LHE!
    expect(pkg.firstCity).toBe("Makkah");
    expect(pkg.makkahNights).toBe(11); // 6 derived from dates + 5; NOT double-counted with "Dar Al Makkah" in Madinah
    expect(pkg.madinahNights).toBe(8);
    expect(pkg.makkahHotel?.name).toContain("Makkah Hotel One");
    expect(pkg.makkahHotel?.name).toContain("Makkah Hotel Two");
    expect(pkg.roomRates.sharing.tfcNetPkr).toBe(295000); // incentive deducted from packageTotals
    expect(pkg.roomRates.triple.tfcNetPkr).toBe(340000); // incentive NOT subtracted from rooms.triple fallback
    expect(pkg.childWithoutBedNetPkr).toBe(195000);
    expect(pkg.infantNetPkr).toBe(45000);
    expect(normalizeTfcNetPkr(4000, 5000)).toBeNull();

    const synced = buildAlRamlahVendorSyncV2({ packages: [pkg] });
    expect(synced.packages[0]?.durationDays).toBe(20); // 2026-12-23 - 2026-12-04 + 1
    expect(synced.packages[0]?.returnAirportCode).toBe("MED");

    // 4-leg connecting RT ticket picks turnaround JED and maps to umrah
    const rt4 = normalizeGroupTicket(
      {
        id: 888,
        source: "mct",
        isOwnGroup: false,
        sector: "ISB-MCT-JED-MCT-ISB",
        type: "UMRAH",
        available_no_of_pax: 4,
        price: 175000,
        sale_price: 175000,
        dept_date: "2026-12-04",
        arv_date: "2026-12-24",
        details: [
          { flight_no: "OV-564", dep_date: "2026-12-04", origin: "ISB", destination: "MCT" },
          { flight_no: "OV-283", dep_date: "2026-12-04", origin: "MCT", destination: "JED" },
          { flight_no: "OV-284", dep_date: "2026-12-24", origin: "JED", destination: "MCT" },
          { flight_no: "OV-563", dep_date: "2026-12-24", origin: "MCT", destination: "ISB" },
        ],
        airline: { airline_name: "SalamAir", short_name: "OV" },
      },
      1000,
    );
    expect(rt4.origin).toBe("ISB");
    expect(rt4.destination).toBe("JED");
    expect(rt4.isRoundTrip).toBe(true);
    const rt4Sync = buildAlRamlahVendorSyncV2({ tickets: [rt4] });
    expect(rt4Sync.tickets[0]?.category).toBe("umrah");

    // Round-trip UAE maps to gulf_other, never uae_one_way
    const uaeRt = normalizeGroupTicket(
      {
        id: 889,
        source: "mct",
        isOwnGroup: false,
        sector: "LHE-DXB-LHE",
        type: "UAE",
        available_no_of_pax: 4,
        price: 99000,
        sale_price: 99000,
        dept_date: "2026-12-04",
        arv_date: "2026-12-10",
        details: [],
        airline: { airline_name: "flydubai", short_name: "FZ" },
      },
      1000,
    );
    const uaeRtSync = buildAlRamlahVendorSyncV2({ tickets: [uaeRt] });
    expect(uaeRtSync.tickets[0]?.category).toBe("gulf_other");
  });

  it("covers: E-117 & E-121 — WhatsApp quote retail infant, empty hotel brand scrub, 'The Flight Center' & confirmedBaseTotalPkr", () => {
    const ticket = normalizeOwnGroupTicket(
      {
        _id: "6b07dd234d15207003a20da4",
        sector: "LHE-JED-LHE",
        airline: "Saudia",
        groupCategory: "Umrah Groups",
        groupType: "Umrah Groups",
        totalSeats: 10,
        internalStatus: "Public",
        flights: [
          { airline: "Saudia", flightNo: "SV 735", depDate: "2026-12-04", sectorFrom: "LHE", sectorTo: "JED", baggage: "23kg", meal: "Yes" },
        ],
        price: {
          sellingAdultPriceB2B: 175000,
          sellingChildPriceB2B: 155000,
          sellingInfantPriceB2B: 35000,
        },
      },
      0,
      { markupPkr: 5000 },
    );

    const tQuote = formatAlRamlahTicketWhatsAppQuote([ticket], {
      customNote: "Via The Flight Center and TFC desk",
    });
    // Spec 0064 (AC-3): infant markup aligns with web/ (Math.max(2500, Math.round(5000 * 0.25)) = 2500)
    expect(tQuote).toContain("Infant: PKR 37,500");
    expect(tQuote).not.toContain("35,000");
    expect(tQuote).not.toMatch(/the flight center|\btfc\b/i);

    expect(stripSupplierBrandingToEmpty("AL JUHANI TFC 999")).toBe("AL JUHANI");
    expect(stripSupplierBranding("Source TFC Tours")).toContain("Al Ramlah Offer");

    const pkg = normalizeRawPackage(
      {
        _id: "p-q",
        packageName: "TFC 798",
        packageSource: "local-db",
        days: 14,
        availableRooms: 10,
        internalStatus: "Public",
        flights: [],
        hotels: [
          { name: "AL JUHANI TFC 999", rating: 4, nights: 14, location: { city: "Makkah", distance: "500" } },
        ],
        transports: [],
        visa: null,
        packageTotals: { shared: 100000, childWithoutBed: 0, infant: 0 },
        rooms: null,
      },
      { markupPkr: 10000 },
    );
    const pQuote = formatAlRamlahWhatsAppQuote([pkg]);
    expect(pQuote).toContain("AL JUHANI");
    expect(pQuote).not.toContain("Al Ramlah Offer");

    const fam = computeFamilyPricing({
      roomType: "quad",
      adultNetPkr: 300000,
      childWithoutBedNetPkr: null,
      infantNetPkr: null,
      party: { adults: 2, childrenWithBed: 0, childrenWithoutBed: 1, infants: 1 },
      markup: { markupPkr: 10000 },
    });
    expect(fam.confirmedBaseTotalPkr).toBe(620000);
    expect(fam.allComponentsConfirmed).toBe(false);
  });

  it("covers: Shared Daemon E-122 — dead/unresponsive EADDRINUSE returns role none", async () => {
    const sockets = new Set<Socket>();
    const deadServer = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.destroy();
    });
    await new Promise<void>((resolve) => deadServer.listen(0, "127.0.0.1", resolve));
    const deadAddr = deadServer.address();
    const deadPort = typeof deadAddr === "object" && deadAddr ? deadAddr.port : 0;
    try {
      const deadHandle = await startCoordinatorServer(createStubCore(), {
        port: deadPort,
        probeRetries: 1,
      });
      expect(deadHandle.role).toBe("none");
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => deadServer.close(() => resolve()));
    }
  });

  it("covers: Shared Daemon & CLI — Object.hasOwn allowlist, RemoteCore 429 reconstruction, token unlink & default matrix", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "tfc-phase2-coord-"));
    cleanupDirs.push(tmp);
    const tokenFile = join(tmp, "token");

    const cooldownErr = new TfcCooldownError({
      status: 429,
      reason: "Upstream rate limit",
      cooldownUntilIso: "2026-12-09T18:00:00.000Z",
    });
    const owner = await startCoordinatorServer(
      createStubCore({
        packages_search: async () => {
          throw cooldownErr;
        },
        export_alramlah: async (args) => ({ receivedGroupBy: args.groupByFlightMatrix }),
      }),
      { port: 0, tokenFile },
    );
    cleanupHandles.push(owner);
    expect(owner.role).toBe("owner");
    expect(existsSync(tokenFile)).toBe(true);

    const token = readFileSync(tokenFile, "utf8").trim();
    const protoRes = await fetch(`http://127.0.0.1:${owner.port}/api/toString`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-tfc-token": token },
      body: "{}",
    });
    expect(protoRes.status).toBe(404);

    const remote = new RemoteCore(owner.port, tokenFile, 5_000);
    await expect(remote.packages_search({})).rejects.toMatchObject({
      name: "TfcCooldownError",
      status: 429,
      cooldownUntilIso: "2026-12-09T18:00:00.000Z",
    });

    const cliExportDefault = (await dispatchCliCommand(remote, "export", [])) as {
      receivedGroupBy?: boolean;
    };
    expect(cliExportDefault.receivedGroupBy).toBe(true);
    const cliExportFlat = (await dispatchCliCommand(remote, "export", ["--flat"])) as {
      receivedGroupBy?: boolean;
    };
    expect(cliExportFlat.receivedGroupBy).toBe(false);

    await owner.close();
    expect(existsSync(tokenFile)).toBe(false);
  });

  it("covers: PKT h23 clock, TaskTracker LRU/TTL eviction, CF 200 challenge & VITEST-only bypass", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "tfc-phase2-hygiene-"));
    cleanupDirs.push(tmp);

    // 1. PKT midnight h23 clock never emits 24:xx:xx
    expect(formatPktTimestamp(new Date("2026-12-08T19:00:05.000Z"))).toBe(
      "2026-12-09 00:00:05 PKT",
    );

    // 2. TaskTracker LRU max=50 & 15m TTL eviction
    let trackerNow = 1_000;
    const tracker = new TaskTracker(15, {
      completedTtlMs: 900_000,
      maxCompleted: 3,
      nowFn: () => trackerNow,
    });
    const t1 = (await tracker.runPatient("tool1", new Promise((r) => setTimeout(() => r(1), 40)))) as { task_id: string };
    const t2 = (await tracker.runPatient("tool2", new Promise((r) => setTimeout(() => r(2), 40)))) as { task_id: string };
    const t3 = (await tracker.runPatient("tool3", new Promise((r) => setTimeout(() => r(3), 40)))) as { task_id: string };
    await new Promise((r) => setTimeout(r, 60));
    await tracker.waitForTasks([t1.task_id], 1, 100);
    await tracker.runPatient("tool4", new Promise((r) => setTimeout(() => r(4), 40)));
    await new Promise((r) => setTimeout(r, 60));
    const remainingIds = tracker.listSummaries().map((s) => s.task_id);
    expect(remainingIds).toHaveLength(3);
    expect(remainingIds).not.toContain(t2.task_id);
    expect(remainingIds).toContain(t1.task_id);
    expect(remainingIds).toContain(t3.task_id);
    trackerNow += 900_001;
    expect(tracker.listSummaries()).toHaveLength(0);

    // 3. Breaker status codes (500, 520..530) & HTTP-200 Cloudflare HTML challenge + VITEST-only bypass
    expect(isTfcCircuitBreakerStatus(500)).toBe(true);
    expect(isTfcCircuitBreakerStatus(520)).toBe(true);
    expect(isTfcCircuitBreakerStatus(524)).toBe(true);
    expect(isTfcCircuitBreakerStatus(530)).toBe(true);
    expect(detectTfcChallengeBody("<html><title>Just a moment...</title><script>window._cf_chl_opt={}</script></html>", "text/html")).toBeTruthy();
    expect(detectTfcChallengeBody('{"success":true,"data":[]}', "application/json")).toBeNull();
    expect(detectTfcChallengeBody("ok", "text/plain", "challenge")).toBeTruthy();

    const slotCooldownFile = join(tmp, "cooldown-slot.json");
    const prevVitest = process.env.VITEST;
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      delete process.env.VITEST;
      process.env.NODE_ENV = "test";
      let fakeMs = 10_000;
      const sleeps: number[] = [];
      await waitForTfcPacingSlot({
        cooldownFilePath: slotCooldownFile,
        nowFn: () => fakeMs,
        sleepFn: async (ms) => {
          sleeps.push(ms);
          fakeMs += ms;
        },
        randomFn: () => 0,
      });
      await waitForTfcPacingSlot({
        cooldownFilePath: slotCooldownFile,
        nowFn: () => fakeMs,
        sleepFn: async (ms) => {
          sleeps.push(ms);
          fakeMs += ms;
        },
        randomFn: () => 0,
      });
      expect(sleeps).toEqual([4_000]);
    } finally {
      if (prevVitest !== undefined) process.env.VITEST = prevVitest;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });
});
