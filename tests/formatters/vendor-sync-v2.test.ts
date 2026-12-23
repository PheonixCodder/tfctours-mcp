import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ALRAMLAH_SYNC_URL,
  loadAlRamlahSyncConfig,
} from "../../src/auth-vault.js";
import { shapes } from "../../src/core.js";
import {
  AlRamlahVendorSyncHotelOptionV2Schema,
  AlRamlahVendorSyncPackageV2Schema,
  AlRamlahVendorSyncPayloadV2Schema,
  alRamlahVendorSyncPayloadV2Schema,
  buildAlRamlahVendorSyncV2,
  pushAlRamlahVendorSync,
  validateAlRamlahSyncUrl,
} from "../../src/formatters/alramlah-studio.js";
import { normalizeRawPackage } from "../../src/site/packages.js";
import {
  normalizeGroupTicket,
  normalizeOwnGroupTicket,
} from "../../src/site/tickets.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  delete process.env.ALRAMLAH_SYNC_URL;
  delete process.env.ALRAMLAH_SYNC_TOKEN;
});

describe("Al Ramlah Vendor Sync v2 Contract & Push (Spec 0011, OD-07)", () => {
  it("covers: AC-1 — preserves upstreamSource (local-db vs upsky), trueNetPkr, null On-Request tiers, open-jaw sector, and land-only mode", () => {
    const resoldUpskyPkg = normalizeRawPackage(
      {
        _id: "6af6ec1a210aade75725b999",
        packageName: "TFC 999 UpSky Resold",
        packageSource: "upsky",
        days: 15,
        availableRooms: 18,
        internalStatus: "Public",
        flights: [
          {
            airline: "Saudia Airlnes",
            flightNo: "SV 735",
            depDate: "2026-12-04T00:00:00.000Z",
            depTime: "11:25",
            arrDate: "2026-12-04T00:00:00.000Z",
            arrTime: "15:05",
            sectorFrom: "LHE",
            sectorTo: "JED",
            baggage: "23kg",
            meal: "Yes",
          },
          {
            airline: "Saudia Airlnes",
            flightNo: "SV 722",
            depDate: "2026-12-19T00:00:00.000Z",
            depTime: "17:00",
            arrDate: "2026-12-19T00:00:00.000Z",
            arrTime: "23:45",
            sectorFrom: "MED",
            sectorTo: "LHE",
            baggage: "46kg",
            meal: "Yes",
          },
        ],
        hotels: [
          {
            name: "AL JUHANI AJYAD TFC 999 MAKKAH",
            rating: 4,
            checkIn: "2026-12-04T00:00:00.000Z",
            checkOut: "2026-12-12T00:00:00.000Z",
            nights: 8,
            location: { city: "Makkah", distance: "500", mapUrl: null },
          },
          {
            name: "SHUQAQ FALAH AWALI (600 M) MADINAH",
            rating: 3,
            checkIn: "2026-12-12T00:00:00.000Z",
            checkOut: "2026-12-19T00:00:00.000Z",
            nights: 7,
            location: { city: "Madinah", distance: "600", mapUrl: null },
          },
        ],
        transports: [{ route: "JED-MAK-MED-MED-APT", transportType: "Bus" }],
        visa: { visaType: "01 PAX", withTransport: false },
        packageTotals: {
          double: 350000,
          triple: 320000,
          quad: 295000,
          shared: 285000,
          quint: 0,
          childWithoutBed: 0,
          infant: 0,
          incentive: 5000,
        },
        rooms: null,
      },
      { markupPkr: 25000 }, // Markup MUST NEVER leak into v2 trueNetPkr
    );

    const landOnlyPkg = normalizeRawPackage({
      _id: "pkg-land-01",
      packageName: "Local Makkah Land Only",
      packageSource: "local-db",
      days: 10,
      availableRooms: 5,
      internalStatus: "Public",
      flights: [],
      hotels: [
        {
          name: "RAWAFED AL ASIMAH (SHUTTLE SERVICES) MAKKAH",
          rating: 3,
          nights: 10,
          location: { city: "Makkah", distance: "1500", mapUrl: null },
        },
      ],
      transports: [],
      visa: null,
      packageTotals: {
        shared: 90000,
        quad: 105000,
        triple: 0,
        double: null,
        quint: 0,
        childWithoutBed: 60000,
        infant: 0,
        incentive: 0,
      },
      rooms: null,
    });

    const payload = buildAlRamlahVendorSyncV2({
      packages: [resoldUpskyPkg, landOnlyPkg],
      exportedAtIso: "2026-11-27T18:00:00.000Z",
    });

    expect(() => alRamlahVendorSyncPayloadV2Schema.parse(payload)).not.toThrow();
    expect(payload.schemaVersion).toBe("al-ramlah-vendor-sync/v2.1");
    expect(payload.vendor).toBe("tfctours");
    expect(payload.packages).toHaveLength(2);

    const first = payload.packages[0]!;
    expect(first.vendorExternalRef).toBe("tfc:6af6ec1a210aade75725b999");
    expect(first.flightGroupKey).toBe(
      "tfc:flight:LHE:2026-12-04:2026-12-19:16d:SV735:SV722:upsky",
    );
    expect(first.upstreamSource).toBe("upsky");
    expect(first.packageMode).toBe("with_flight");
    expect(first.gatewayCode).toBe("LHE");
    expect(first.arrivalAirportCode).toBe("JED");
    expect(first.returnAirportCode).toBe("MED");
    expect(first.sectorSummary).toBe("LHE-JED-MED-LHE");
    expect(first.airlineName).toBe("Saudia");
    expect(first.airlineIataCode).toBe("SV");
    expect(first.outboundFlight).toEqual({
      flightNumber: "SV 735",
      departureDate: "2026-12-04",
      departureTime: "11:25",
      arrivalTime: "15:05",
      baggage: "23kg",
      mealIncluded: true,
      isDirect: true,
    });
    expect(first.returnFlight).toEqual({
      flightNumber: "SV 722",
      departureDate: "2026-12-19",
      departureTime: "17:00",
      arrivalTime: "23:45",
      baggage: "46kg",
    });
    expect(first.seatsAvailable).toBe(18);
    expect(first.makkahHotel.name).not.toMatch(/tfc\s*999/i);
    expect(first.makkahHotel.road).toBe("Ajyad");
    expect(first.madinahHotel?.road).toBe("Awali");
    expect(first.includesVisa).toBe(true);
    expect(first.includesTransport).toBe(true);
    expect(first.includesZiyarat).toBe(false);
    // True net PKR subtracts 5,000 incentive and excludes 25,000 retail markup
    expect(first.trueNetPkr).toEqual({
      sharing: 280000,
      quint: null,
      quad: 290000,
      triple: 315000,
      double: 345000,
      childWithoutBed: null,
      infant: null,
    });

    const second = payload.packages[1]!;
    expect(second.upstreamSource).toBe("local-db");
    expect(second.packageMode).toBe("land_only");
    expect(second.gatewayCode).toBe("OWN");
    expect(second.outboundFlight).toBeNull();
    expect(second.returnFlight).toBeNull();
    expect(second.returnAirportCode).toBeNull();
    expect(second.makkahHotel.isShuttle).toBe(true);
    expect(second.trueNetPkr).toEqual({
      sharing: 90000,
      quint: null,
      quad: 105000,
      triple: null,
      double: null,
      childWithoutBed: 60000,
      infant: null,
    });
  });

  it("covers: AC-2 — maps own (tfc-own) and unified (mct, al-haider) tickets across all 5 categories with trueNetPkr", () => {
    const ownUmrah = normalizeOwnGroupTicket(
      {
        _id: "own-001",
        sector: "LHE-JED-LHE",
        airline: "Saudia Airlnes",
        groupCategory: "Umrah Groups",
        groupType: "Umrah Groups",
        totalSeats: 20,
        totalSeatsAfterPartial: 16,
        flights: [
          {
            airline: "Saudia Airlnes",
            flightNo: "SV 735",
            depDate: "2026-12-04T00:00:00.000Z",
            depTime: "11:25",
            sectorFrom: "LHE",
            sectorTo: "JED",
            baggage: "23kg",
            meal: "Yes",
          },
          {
            airline: "Saudia Airlnes",
            flightNo: "SV 738",
            depDate: "2026-12-24T00:00:00.000Z",
            depTime: "17:35",
            sectorFrom: "JED",
            sectorTo: "LHE",
            baggage: "46kg",
            meal: "Yes",
          },
        ],
        price: {
          sellingAdultPriceB2B: 175000,
          sellingChildPriceB2B: 155000,
          sellingInfantPriceB2B: 35000,
          buyingAdultPrice: 170000,
        },
      },
      1000,
    );

    const mctConnectingKsa = normalizeGroupTicket(
      {
        id: 12387,
        source: "mct",
        isOwnGroup: false,
        sector: "ISB-MCT-JED",
        sectorKey: "ISB-MCT-JED",
        type: "KSA ONEWAY",
        available_no_of_pax: 4,
        price: 90000,
        sale_price: 90000,
        childPrice: 0,
        infantPrice: 0,
        baggage: "20+5 20+5",
        meal: "No",
        dept_date: "2026-11-29",
        arv_date: "2026-11-29",
        details: [
          {
            flight_no: "OV-564",
            dep_date: "2026-11-29",
            dept_time: "04:25:00",
            origin: "Islamabad",
            destination: "Muscat",
          },
          {
            flight_no: "OV-283",
            dep_date: "2026-11-29",
            dept_time: "08:40:00",
            origin: "Muscat",
            destination: "Jeddah",
          },
        ],
        airline: { airline_name: "SalamAir", short_name: "OV" },
      },
      1000,
    );

    const mctElqBus = normalizeGroupTicket(
      {
        id: 12290,
        source: "mct",
        isOwnGroup: false,
        sector: "ISB-ELQ (ELQ TO RUH BY BUS )",
        sectorKey: "ISB-ELQ (ELQ TO RUH BY BUS )",
        type: "KSA ONEWAY",
        available_no_of_pax: 2,
        price: 96000,
        sale_price: 96000,
        childPrice: 0,
        infantPrice: 0,
        baggage: "40+07",
        meal: "Yes",
        dept_date: "2026-12-01",
        arv_date: null,
        details: [
          {
            flight_no: "RX9662",
            dep_date: "2026-12-01",
            dept_time: "16:35:00",
            origin: "ISB",
            destination: "ELQ (ELQ TO RUH BY BUS )",
          },
        ],
        airline: { airline_name: "Riyadh Air", short_name: "RX" },
      },
      1000,
    );

    const alHaiderUae = normalizeGroupTicket(
      {
        id: 4102,
        source: "al-haider",
        isOwnGroup: false,
        sector: "LHE-DXB",
        sectorKey: "LHE-DXB",
        type: "UAE ONEWAY",
        available_no_of_pax: 6,
        price: 74000,
        sale_price: 74000,
        childPrice: 0,
        infantPrice: 0,
        baggage: "20+7",
        meal: "No",
        dept_date: "2026-12-10",
        arv_date: null,
        details: [
          {
            flight_no: "PA 410",
            dep_date: "2026-12-10",
            dept_time: "08:15:00",
            origin: "LAHORE",
            destination: "DUBAI",
          },
        ],
        airline: { airline_name: "AirBlue", short_name: "PA" },
      },
      1000,
    );

    const gulfBahrain = normalizeGroupTicket(
      {
        id: 12128,
        source: "mct",
        isOwnGroup: false,
        sector: "ISB-BAH",
        type: "BAHRAIN ONEWAY",
        available_no_of_pax: 1,
        price: 94000,
        sale_price: 94000,
        childPrice: 0,
        infantPrice: 0,
        baggage: "20+10",
        meal: "No",
        dept_date: "2026-12-03",
        arv_date: null,
        details: [
          {
            flight_no: "9P764",
            dep_date: "2026-12-03",
            dept_time: "19:40:00",
            origin: "ISB",
            destination: "BAH",
          },
        ],
        airline: { airline_name: "Fly Jinah", short_name: "9P" },
      },
      1000,
    );

    const ukOther = normalizeGroupTicket(
      {
        id: 5001,
        source: "al-haider",
        isOwnGroup: false,
        sector: "ISB-LHR",
        type: "UK ONEWAY",
        available_no_of_pax: 3,
        price: 165000,
        sale_price: 165000,
        childPrice: 0,
        infantPrice: 0,
        baggage: "30+7",
        meal: "Yes",
        dept_date: "2026-12-15",
        arv_date: null,
        details: [
          {
            flight_no: "PK 785",
            dep_date: "2026-12-15",
            dept_time: "10:00:00",
            origin: "ISLAMABAD",
            destination: "LONDON",
          },
        ],
        airline: { airline_name: "Pakistan International Airlines", short_name: "PK" },
      },
      1000,
    );

    const payload = buildAlRamlahVendorSyncV2({
      packages: [],
      tickets: [
        ownUmrah,
        mctConnectingKsa,
        mctElqBus,
        alHaiderUae,
        gulfBahrain,
        ukOther,
      ],
    });

    expect(() => alRamlahVendorSyncPayloadV2Schema.parse(payload)).not.toThrow();
    expect(payload.tickets).toHaveLength(6);

    const [tOwn, tKsa, tElq, tUae, tGulf, tUk] = payload.tickets;
    expect(tOwn).toMatchObject({
      vendorExternalRef: "tfc-tix:tfc-own:own-001",
      upstreamSource: "tfc-own",
      category: "umrah",
      isRoundTrip: true,
      originCode: "LHE",
      destinationCode: "JED",
      airlineName: "Saudia",
      airlineIataCode: "SV",
      outboundFlightNumber: "SV 735",
      returnFlightNumber: "SV 738",
      returnDate: "2026-12-24",
      seatsAvailable: 16,
      trueNetPkr: { adult: 175000, child: 155000, infant: 35000 },
    });

    expect(tKsa).toMatchObject({
      vendorExternalRef: "tfc-tix:mct:12387",
      upstreamSource: "mct",
      category: "ksa_one_way",
      isRoundTrip: false,
      originCode: "ISB",
      destinationCode: "JED",
      airlineName: "SalamAir",
      airlineIataCode: "OV",
      returnFlightNumber: null,
      returnDate: null,
      trueNetPkr: { adult: 91000, child: null, infant: null },
    });

    expect(tElq).toMatchObject({
      category: "ksa_one_way",
      originCode: "ISB",
      destinationCode: "ELQ",
      airlineName: "Riyadh Air",
      airlineIataCode: "RX",
    });

    expect(tUae).toMatchObject({
      upstreamSource: "al-haider",
      category: "uae_one_way",
      destinationCode: "DXB",
      airlineIataCode: "PA",
    });

    expect(tGulf).toMatchObject({
      category: "gulf_other",
      destinationCode: "BAH",
      airlineIataCode: "9P",
    });

    expect(tUk).toMatchObject({
      upstreamSource: "al-haider",
      category: "uk_other",
      destinationCode: "LON",
      airlineIataCode: "PK",
    });
  });

  it("covers: AC-3 — loads sync config from process.env or ~/.tfctours-mcp/.env, enforces URL allowlist, and POSTs with Bearer auth", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "tfc-sync-"));
    tempDirs.push(tmp);
    const envPath = join(tmp, ".env");

    // Default URL when env/vault absent
    expect(loadAlRamlahSyncConfig(envPath)).toEqual({
      syncUrl: DEFAULT_ALRAMLAH_SYNC_URL,
      token: null,
      tokenSource: "none",
    });

    // Vault fallback
    writeFileSync(
      envPath,
      'ALRAMLAH_SYNC_URL="https://alramlahtravels.com/api/admin/vendor-sync"\nALRAMLAH_SYNC_TOKEN=vault-sync-token-123\n',
      "utf8",
    );
    expect(loadAlRamlahSyncConfig(envPath)).toEqual({
      syncUrl: "https://alramlahtravels.com/api/admin/vendor-sync",
      token: "vault-sync-token-123",
      tokenSource: "vault",
    });

    // process.env overrides vault
    process.env.ALRAMLAH_SYNC_URL = "http://127.0.0.1:3000/api/admin/vendor-sync";
    process.env.ALRAMLAH_SYNC_TOKEN = "env-sync-token-456";
    expect(loadAlRamlahSyncConfig(envPath)).toEqual({
      syncUrl: "http://127.0.0.1:3000/api/admin/vendor-sync",
      token: "env-sync-token-456",
      tokenSource: "env",
    });

    // URL allowlist guard
    expect(validateAlRamlahSyncUrl("http://localhost:3000/api/admin/vendor-sync").hostname).toBe("localhost");
    expect(validateAlRamlahSyncUrl("http://127.0.0.1:3000/api/admin/vendor-sync").hostname).toBe("127.0.0.1");
    expect(validateAlRamlahSyncUrl("https://alramlahtravels.com/api/admin/vendor-sync").hostname).toBe("alramlahtravels.com");
    expect(() => validateAlRamlahSyncUrl("https://groups.tfctours.com/api/bookings/create")).toThrow(/CONST-SEC-01/);
    expect(() => validateAlRamlahSyncUrl("https://evil.example.com/api/admin/vendor-sync")).toThrow(/allowlist/i);
    expect(() => validateAlRamlahSyncUrl("http://alramlahtravels.com/api/admin/vendor-sync")).toThrow(/allowlist/i);

    const payload = buildAlRamlahVendorSyncV2({ packages: [], tickets: [] });
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedAuth = "";
    let capturedBody = "";

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedMethod = init?.method ?? "";
      const hdrs = new Headers(init?.headers);
      capturedAuth = hdrs.get("authorization") ?? "";
      capturedBody = typeof init?.body === "string" ? init.body : "";
      return new Response(JSON.stringify({ imported: { packages: 0, tickets: 0 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const result = await pushAlRamlahVendorSync(payload, {
      credentialsFile: envPath,
      fetchImpl: mockFetch,
    });

    expect(capturedUrl).toBe("http://127.0.0.1:3000/api/admin/vendor-sync");
    expect(capturedMethod).toBe("POST");
    expect(capturedAuth).toBe("Bearer env-sync-token-456");
    expect(JSON.parse(capturedBody)).toMatchObject({
      schemaVersion: "al-ramlah-vendor-sync/v2.1",
      vendor: "tfctours",
    });
    expect(result).toMatchObject({
      ok: true,
      status: 200,
      schemaVersion: "al-ramlah-vendor-sync/v2.1",
      vendor: "tfctours",
      packagesSent: 0,
      ticketsSent: 0,
      response: { imported: { packages: 0, tickets: 0 } },
    });

    // Non-OK status returns structured failure without throwing
    const mockFailFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });

    const failResult = await pushAlRamlahVendorSync(payload, {
      syncUrl: "https://alramlahtravels.com/api/admin/vendor-sync",
      token: "override-token-789",
      fetchImpl: mockFailFetch,
    });
    expect(failResult).toMatchObject({
      ok: false,
      status: 401,
      syncUrl: "https://alramlahtravels.com/api/admin/vendor-sync",
      response: { error: "Unauthorized" },
    });

    // Rejects push without token
    delete process.env.ALRAMLAH_SYNC_TOKEN;
    const emptyEnv = join(tmp, ".empty.env");
    writeFileSync(emptyEnv, "", "utf8");
    await expect(
      pushAlRamlahVendorSync(payload, {
        credentialsFile: emptyEnv,
        fetchImpl: mockFetch,
      }),
    ).rejects.toThrow(/ALRAMLAH_SYNC_TOKEN/);
  });

  it("covers: AC-4 — validates all empirical TFC live fixtures (27 packages + 336 own/unified tickets) under v2 Zod schema", () => {
    const rawUmrah = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-113-api-umrahpackages.json", "utf8"),
    ) as { body?: { data?: unknown[] }; data?: unknown[] };
    const rawUnified = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-132-api-sector-getUnifiedGroups.json", "utf8"),
    ) as { body?: { data?: unknown[] }; data?: unknown[] };
    const rawOwn = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-111-api-group-ticketing.json", "utf8"),
    ) as { body?: { data?: unknown[] }; data?: unknown[] };

    const pkgList = (rawUmrah.body?.data ?? rawUmrah.data ?? []) as Parameters<
      typeof normalizeRawPackage
    >[0][];
    const unifiedList = (rawUnified.body?.data ?? rawUnified.data ?? []) as Parameters<
      typeof normalizeGroupTicket
    >[0][];
    const ownList = (rawOwn.body?.data ?? rawOwn.data ?? []) as Parameters<
      typeof normalizeOwnGroupTicket
    >[0][];

    const packages = pkgList.map((raw) => normalizeRawPackage(raw));
    const tickets = [
      ...ownList.map((raw) => normalizeOwnGroupTicket(raw, 1000)),
      ...unifiedList.map((raw) => normalizeGroupTicket(raw, 1000)),
    ];

    const payload = buildAlRamlahVendorSyncV2({ packages, tickets });
    expect(() => alRamlahVendorSyncPayloadV2Schema.parse(payload)).not.toThrow();
    expect(payload.packages.length).toBe(27);
    expect(payload.tickets.length).toBe(336);
    expect(payload.tickets.some((t) => t.upstreamSource === "tfc-own")).toBe(true);
    expect(payload.tickets.some((t) => t.upstreamSource === "mct")).toBe(true);
    expect(payload.tickets.some((t) => t.upstreamSource === "al-haider")).toBe(true);
    expect(payload.calculatorCatalog).toBeUndefined();
    expect(payload.packages[0]?.hotelOptions).toBeUndefined();
  });

  it("covers: AC-5 — skips genuinely unpriced package shells cleanly and groups packages when groupByFlightMatrix is true", () => {
    const pricedOptionA = normalizeRawPackage({
      _id: "pkg-matrix-a",
      packageName: "TFC 901",
      packageSource: "local-db",
      days: 20,
      availableRooms: 12,
      internalStatus: "Public",
      flights: [
        {
          airline: "Saudia Airlnes",
          flightNo: "SV 735",
          depDate: "2026-12-04T00:00:00.000Z",
          depTime: "11:25",
          arrDate: "2026-12-04T00:00:00.000Z",
          arrTime: "15:05",
          sectorFrom: "LHE",
          sectorTo: "JED",
          baggage: "23kg",
          meal: "Yes",
        },
        {
          airline: "Saudia Airlnes",
          flightNo: "SV 738",
          depDate: "2026-12-24T00:00:00.000Z",
          depTime: "17:35",
          arrDate: "2026-12-24T00:00:00.000Z",
          arrTime: "23:55",
          sectorFrom: "JED",
          sectorTo: "LHE",
          baggage: "46kg",
          meal: "Yes",
        },
      ],
      hotels: [
        {
          name: "AL JUHANI AJYAD (500-550 M) MAKKAH",
          rating: 4,
          nights: 10,
          location: { city: "Makkah", distance: "500", mapUrl: null },
        },
        {
          name: "DIYAR SAFA MADINAH",
          rating: 3,
          nights: 10,
          location: { city: "Madinah", distance: "700", mapUrl: null },
        },
      ],
      transports: [{ route: "JED-MAK-MED-JED", transportType: "Bus" }],
      visa: { visaType: "01 PAX", withTransport: false },
      packageTotals: {
        shared: 310000,
        quad: 325000,
        triple: 355000,
        double: 410000,
        quint: 0,
        childWithoutBed: 0,
        infant: 0,
        incentive: 0,
      },
      rooms: null,
    });

    const pricedOptionB = normalizeRawPackage({
      _id: "pkg-matrix-b",
      packageName: "TFC 902",
      packageSource: "local-db",
      days: 20,
      availableRooms: 24,
      internalStatus: "Public",
      flights: [
        {
          airline: "Saudia Airlnes",
          flightNo: "SV 735",
          depDate: "2026-12-04T00:00:00.000Z",
          depTime: "11:25",
          arrDate: "2026-12-04T00:00:00.000Z",
          arrTime: "15:05",
          sectorFrom: "LHE",
          sectorTo: "JED",
          baggage: "23kg",
          meal: "Yes",
        },
        {
          airline: "Saudia Airlnes",
          flightNo: "SV 738",
          depDate: "2026-12-24T00:00:00.000Z",
          depTime: "17:35",
          arrDate: "2026-12-24T00:00:00.000Z",
          arrTime: "23:55",
          sectorFrom: "JED",
          sectorTo: "LHE",
          baggage: "46kg",
          meal: "Yes",
        },
      ],
      hotels: [
        {
          name: "RAWAFED AL ASIMAH (SHUTTLE SERVICES) MAKKAH",
          rating: 3,
          nights: 10,
          location: { city: "Makkah", distance: "1500", mapUrl: null },
        },
        {
          name: "MANAZIL AL MARHJAAN MADINAH",
          rating: 3,
          nights: 10,
          location: { city: "Madinah", distance: "1000", mapUrl: null },
        },
      ],
      transports: [],
      visa: { visaType: "01 PAX", withTransport: false },
      packageTotals: {
        shared: 270000,
        quad: 280000,
        triple: 305000,
        double: 335000,
        quint: 0,
        childWithoutBed: 0,
        infant: 0,
        incentive: 0,
      },
      rooms: null,
    });

    const unpricedShell = normalizeRawPackage({
      _id: "pkg-shell-unpriced",
      packageName: "TFC Draft Shell",
      packageSource: "local-db",
      days: 15,
      availableRooms: 0,
      internalStatus: "Public",
      flights: [
        {
          airline: "Saudia Airlnes",
          flightNo: "SV 735",
          depDate: "2026-12-04T00:00:00.000Z",
          depTime: "11:25",
          arrDate: "2026-12-04T00:00:00.000Z",
          arrTime: "15:05",
          sectorFrom: "LHE",
          sectorTo: "JED",
          baggage: "23kg",
          meal: "Yes",
        },
      ],
      hotels: [],
      transports: [],
      visa: null,
      packageTotals: {
        shared: 0,
        quint: 0,
        quad: 0,
        triple: 0,
        double: null,
        childWithoutBed: 0,
        infant: 0,
        incentive: 0,
      },
      rooms: null,
    });

    const ungrouped = buildAlRamlahVendorSyncV2({
      packages: [pricedOptionA, unpricedShell, pricedOptionB],
    });
    expect(ungrouped.packages).toHaveLength(2);
    expect(ungrouped.packages.every((p) => p.hotelOptions === undefined)).toBe(true);

    const grouped = buildAlRamlahVendorSyncV2({
      packages: [pricedOptionA, unpricedShell, pricedOptionB],
      groupByFlightMatrix: true,
    });
    expect(() => AlRamlahVendorSyncPayloadV2Schema.parse(grouped)).not.toThrow();
    expect(grouped.packages).toHaveLength(1);

    const matrixPkg = grouped.packages[0]!;
    expect(() => AlRamlahVendorSyncPackageV2Schema.parse(matrixPkg)).not.toThrow();
    expect(matrixPkg.vendorExternalRef).toBe(
      "tfc:flight:LHE:2026-12-04:2026-12-24:21d:SV735:SV738:local-db",
    );
    expect(matrixPkg.flightGroupKey).toBe(
      "tfc:flight:LHE:2026-12-04:2026-12-24:21d:SV735:SV738:local-db",
    );
    expect(matrixPkg.seatsAvailable).toBe(24);
    expect(matrixPkg.includesTransport).toBe(true); // Spec 0064 (MCP-05): group.some() preserves transport if any option includes it
    expect(matrixPkg.trueNetPkr.sharing).toBe(270000);
    expect(matrixPkg.hotelOptions).toHaveLength(2);
    expect(matrixPkg.hotelOptions?.[0]).toMatchObject({
      optionRef: "tfc:pkg-matrix-b",
      makkahNights: 10,
      madinahNights: 10,
      trueNetPkr: { sharing: 270000, quad: 280000 },
    });
    expect(matrixPkg.hotelOptions?.[1]).toMatchObject({
      optionRef: "tfc:pkg-matrix-a",
      trueNetPkr: { sharing: 310000, quad: 325000 },
    });
    for (const opt of matrixPkg.hotelOptions ?? []) {
      expect(() => AlRamlahVendorSyncHotelOptionV2Schema.parse(opt)).not.toThrow();
    }

    // Empirical 27-package fixture groups into 20 non-colliding flight matrices with 27 total hotelOptions (E-106)
    const rawUmrah = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-113-api-umrahpackages.json", "utf8"),
    ) as { body?: { data?: unknown[] }; data?: unknown[] };
    const pkgList = (rawUmrah.body?.data ?? rawUmrah.data ?? []) as Parameters<
      typeof normalizeRawPackage
    >[0][];
    const empiricalGrouped = buildAlRamlahVendorSyncV2({
      packages: pkgList.map((raw) => normalizeRawPackage(raw)),
      groupByFlightMatrix: true,
    });
    expect(() => AlRamlahVendorSyncPayloadV2Schema.parse(empiricalGrouped)).not.toThrow();
    expect(empiricalGrouped.packages).toHaveLength(20);
    const totalOptions = empiricalGrouped.packages.reduce(
      (sum, p) => sum + (p.hotelOptions?.length ?? 0),
      0,
    );
    expect(totalOptions).toBe(27);
  });

  it("covers: AC-6 — maps calculatorCatalog (Makkah/Madinah hotels, Umrah visas, active transports) from synthetic and empirical TFC fixtures", () => {
    const syntheticPayload = buildAlRamlahVendorSyncV2({
      packages: [],
      tickets: [],
      calculatorCatalog: {
        hotels: [
          {
            _id: "h-makkah-slab",
            hotelName: "Slab Only Hotel Ajyad",
            city: "Mecca",
            distance: "400 m",
            rating: 4,
            isActive: true,
            roomOptions: [],
            rateSlabs: [
              {
                fromDate: "2026-10-01",
                toDate: "2027-02-01",
                roomOptions: [
                  { name: "Sharing", sellingPricePerNight: 4200, capacity: 1 },
                  { name: "Standard Seprate Room", sellingPricePerNight: 19500, capacity: 4 },
                ],
              },
            ],
          },
          {
            _id: "h-madinah-inactive",
            hotelName: "Inactive Madinah Hotel",
            city: "Madinah",
            distance: 300,
            rating: 3,
            isActive: false,
            roomOptions: [{ name: "Sharing", sellingPricePerNight: 3000, capacity: 1 }],
          },
          {
            _id: "h-dubai-tour",
            hotelName: "Any Hotel",
            city: "Dubai",
            distance: 0,
            rating: 3,
            isActive: true,
            roomOptions: [{ name: "Standard Room", sellingPricePerNight: 10000, capacity: 2 }],
          },
        ],
        umrahVisas: [
          {
            _id: "v-with",
            visaName: "umrahWithTransport",
            adultVisaSelling: 50000,
            childVisaSelling: 50000,
            infantVisaSelling: 45000,
          },
          {
            _id: "v-zero",
            visaName: "unpricedVisa",
            adultVisaSelling: 0,
            childVisaSelling: 0,
            infantVisaSelling: 0,
          },
        ],
        transports: [
          {
            _id: "tr-1",
            selectTransport: "Private Car",
            route: "\tJeddah --> Makkah ",
            sellingRate: 25000,
            status: "active",
          },
          {
            _id: "tr-zero",
            selectTransport: "Sharing By Bus",
            route: "JED-MAK-MED-MAK-JED",
            sellingRate: 0,
            status: "active",
          },
          {
            _id: "tr-inactive",
            selectTransport: "Private Gmc",
            route: "Makkah --> Madinah",
            sellingRate: 69000,
            status: "inactive",
          },
        ],
      },
    });

    expect(() => AlRamlahVendorSyncPayloadV2Schema.parse(syntheticPayload)).not.toThrow();
    expect(syntheticPayload.calculatorCatalog?.hotels).toEqual([
      {
        vendorHotelRef: "tfc-hotel:h-makkah-slab",
        name: "Slab Only Hotel Ajyad",
        city: "makkah",
        stars: 4,
        distanceMeters: 400,
        isShuttle: false,
        road: "Ajyad",
        sharingNetNightlyPkr: 4200,
        privateRoomNetNightlyPkr: 19500,
      },
    ]);
    expect(syntheticPayload.calculatorCatalog?.visas).toEqual([
      {
        vendorVisaRef: "tfc-visa:v-with",
        title: "umrahWithTransport",
        includesTransport: true,
        adultNetPkr: 50000,
        childNetPkr: 50000,
        infantNetPkr: 45000,
      },
    ]);
    expect(syntheticPayload.calculatorCatalog?.transports).toEqual([
      {
        vendorTransportRef: "tfc-tr:tr-1",
        vehicle: "Private Car",
        route: "Jeddah --> Makkah",
        netPkr: 25000,
      },
    ]);

    // Empirical calculator fixtures (/api/hotels/all + /api/ummrah-visa + /api/transport-route-rates)
    const rawHotels = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-175-api-hotels-all.json", "utf8"),
    ) as { data: unknown[] };
    const rawVisas = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-128-api-ummrah-visa.json", "utf8"),
    ) as unknown[];
    const rawTransports = JSON.parse(
      readFileSync("tests/fixtures/tfc/raw/api-129-api-transport-route-rates.json", "utf8"),
    ) as { data: unknown[] };

    const empiricalCalcPayload = buildAlRamlahVendorSyncV2({
      packages: [],
      tickets: [],
      exportedAtIso: "2026-12-09T12:00:00.000Z",
      calculatorCatalog: {
        hotels: rawHotels.data as NonNullable<
          Parameters<typeof buildAlRamlahVendorSyncV2>[0]["calculatorCatalog"]
        >["hotels"],
        umrahVisas: rawVisas as NonNullable<
          Parameters<typeof buildAlRamlahVendorSyncV2>[0]["calculatorCatalog"]
        >["umrahVisas"],
        transports: rawTransports.data as NonNullable<
          Parameters<typeof buildAlRamlahVendorSyncV2>[0]["calculatorCatalog"]
        >["transports"],
      },
    });

    expect(() => AlRamlahVendorSyncPayloadV2Schema.parse(empiricalCalcPayload)).not.toThrow();
    const calc = empiricalCalcPayload.calculatorCatalog!;
    expect(calc.hotels).toHaveLength(13);
    expect(calc.hotels?.every((h) => h.city === "makkah" || h.city === "madinah")).toBe(true);
    expect(calc.hotels?.find((h) => /Kiswah Tower Hotel/i.test(h.name))).toMatchObject({
      city: "makkah",
      isShuttle: true,
      sharingNetNightlyPkr: null,
      privateRoomNetNightlyPkr: 9240,
    });
    expect(calc.hotels?.find((h) => /Rua Fakhama/i.test(h.name))).toMatchObject({
      city: "madinah",
      isShuttle: false,
      road: "Markazia",
      sharingNetNightlyPkr: 6391,
      privateRoomNetNightlyPkr: 31570,
    });
    expect(calc.hotels?.find((h) => /Nazeel Al- Mashaer/i.test(h.name))).toMatchObject({
      city: "makkah",
      isShuttle: false,
      road: "Ibrahim Khalil",
      sharingNetNightlyPkr: 2369,
      privateRoomNetNightlyPkr: 11552,
    });
    expect(calc.visas).toHaveLength(2);
    expect(calc.visas?.find((v) => v.title === "umrahWithTransport")?.includesTransport).toBe(true);
    expect(calc.visas?.find((v) => v.title === "umrahWithoutTransport")?.includesTransport).toBe(false);
    expect(calc.transports).toHaveLength(61);

    // Verify raised MCP input limits & new flags on export_alramlah and push_alramlah
    const exportSchema = shapes.export_alramlah;
    const pushSchema = shapes.push_alramlah;
    expect(exportSchema.ticketLimit.safeParse(10000).success).toBe(true);
    expect(exportSchema.ticketLimit.safeParse(10001).success).toBe(false);
    expect(exportSchema.ticketLimit.safeParse(0).success).toBe(true);
    expect(exportSchema.ticketIds.safeParse(Array.from({ length: 5000 }, (_, i) => `mct:${i}`)).success).toBe(true);
    expect(exportSchema.packageIds.safeParse(Array.from({ length: 5000 }, (_, i) => `pkg-${i}`)).success).toBe(true);
    expect(exportSchema.groupByFlightMatrix.safeParse(true).success).toBe(true);
    expect(exportSchema.includeCalculatorCatalog.safeParse(true).success).toBe(true);
    expect(pushSchema.ticketLimit.safeParse(10000).success).toBe(true);
    expect(pushSchema.groupByFlightMatrix.safeParse(true).success).toBe(true);
    expect(pushSchema.includeCalculatorCatalog.safeParse(true).success).toBe(true);
  });
});
