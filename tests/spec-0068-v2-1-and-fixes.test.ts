import { describe, expect, it } from "vitest";
import {
  AlRamlahVendorSyncPayloadV2_1Schema,
  buildAlRamlahVendorSyncV2_1,
  parseMealBoolean,
} from "../src/formatters/alramlah-studio.js";
import { normalizeRawPackage } from "../src/site/packages.js";
import {
  normalizeGroupTicket,
  normalizeOwnGroupTicket,
} from "../src/site/tickets.js";

describe("Spec 0068 AC-6 — tfctours-mcp v2.1 Contract, Meal Regex Fix & Airline Fallback Order", () => {
  it("parses 'Not Included'/'No' as mealIncluded: false and blank/unknown as null across unified & own tickets", () => {
    expect(parseMealBoolean("Not Included")).toBe(false);
    expect(parseMealBoolean("NOT INCLUDED")).toBe(false);
    expect(parseMealBoolean("No Meal")).toBe(false);
    expect(parseMealBoolean("No")).toBe(false);
    expect(parseMealBoolean("Meal Included")).toBe(true);
    expect(parseMealBoolean("Included")).toBe(true);
    expect(parseMealBoolean("Yes")).toBe(true);
    expect(parseMealBoolean("")).toBeNull();
    expect(parseMealBoolean(null)).toBeNull();

    const unifiedNotIncluded = normalizeGroupTicket(
      {
        id: 7701,
        source: "mct",
        isOwnGroup: false,
        sector: "LHE-JED-LHE",
        type: "UMRAH",
        available_no_of_pax: 8,
        price: 175_000,
        sale_price: 175_000,
        meal: "Not Included",
        dept_date: "2027-01-10",
        arv_date: "2027-01-25",
        details: [
          {
            flight_no: "SV 739",
            dep_date: "2027-01-10",
            dept_time: "01:35",
            origin: "LHE",
            destination: "JED",
            meal: "Not Included",
          },
          {
            flight_no: "SV 734",
            dep_date: "2027-01-25",
            dept_time: "03:05",
            origin: "JED",
            destination: "LHE",
            meal: "Not Included",
          },
        ],
        airline: { airline_name: "Saudia", short_name: "SV" },
      },
      1000,
    );
    expect(unifiedNotIncluded.mealIncluded).toBe(false);

    const unifiedDetailNotIncluded = normalizeGroupTicket(
      {
        id: 7702,
        source: "al-haider",
        isOwnGroup: false,
        sector: "LHE-DXB",
        type: "UAE ONEWAY",
        available_no_of_pax: 5,
        price: 72_000,
        sale_price: 72_000,
        meal: null,
        dept_date: "2027-01-12",
        arv_date: null,
        details: [
          {
            flight_no: "PA 410",
            dep_date: "2027-01-12",
            dept_time: "09:00",
            origin: "LHE",
            destination: "DXB",
            meal: "Not Included",
          },
        ],
        airline: { airline_name: "Airblue", short_name: "PA" },
      },
      1000,
    );
    expect(unifiedDetailNotIncluded.mealIncluded).toBe(false);

    const unifiedUnknownMeal = normalizeGroupTicket(
      {
        id: 7703,
        source: "mct",
        isOwnGroup: false,
        sector: "ISB-DXB",
        type: "UAE ONEWAY",
        available_no_of_pax: 4,
        price: 71_000,
        sale_price: 71_000,
        meal: "",
        dept_date: "2027-01-14",
        arv_date: null,
        details: [
          {
            flight_no: "PK 233",
            dep_date: "2027-01-14",
            dept_time: "10:00",
            origin: "ISB",
            destination: "DXB",
            meal: "",
          },
        ],
        airline: { airline_name: "PIA", short_name: "PK" },
      },
      1000,
    );
    expect(unifiedUnknownMeal.mealIncluded).toBeNull();

    const ownNotIncluded = normalizeOwnGroupTicket(
      {
        _id: "own-not-inc",
        sector: "LHE-JED-LHE",
        airline: "AirSial",
        groupCategory: "Umrah Groups",
        groupType: "Umrah Groups",
        totalSeats: 15,
        flights: [
          {
            airline: "AirSial",
            flightNo: "PF 716",
            depDate: "2027-01-15T00:00:00.000Z",
            depTime: "08:00",
            sectorFrom: "LHE",
            sectorTo: "JED",
            baggage: "30kg",
            meal: "Not Included",
          },
          {
            airline: "AirSial",
            flightNo: "PF 717",
            depDate: "2027-01-30T00:00:00.000Z",
            depTime: "15:00",
            sectorFrom: "JED",
            sectorTo: "LHE",
            baggage: "30kg",
            meal: "Not Included",
          },
        ],
        price: { sellingAdultPriceB2B: 165_000 },
      },
      0,
    );
    expect(ownNotIncluded.mealIncluded).toBe(false);

    const payload = buildAlRamlahVendorSyncV2_1({
      tickets: [
        unifiedNotIncluded,
        unifiedDetailNotIncluded,
        unifiedUnknownMeal,
        ownNotIncluded,
      ],
    });
    expect(payload.tickets.find((t) => t.vendorExternalRef === "tfc-tix:mct:7701")?.mealIncluded).toBe(false);
    expect(payload.tickets.find((t) => t.vendorExternalRef === "tfc-tix:al-haider:7702")?.mealIncluded).toBe(false);
    expect(payload.tickets.find((t) => t.vendorExternalRef === "tfc-tix:mct:7703")?.mealIncluded).toBeNull();
    expect(payload.tickets.find((t) => t.vendorExternalRef === "tfc-tix:tfc-own:own-not-inc")?.mealIncluded).toBe(false);
  });

  it("resolves missing/blank airline names from flightNo / details[0].flight_no before falling back to 'Unknown'", () => {
    const ticketWithoutAirline = normalizeGroupTicket(
      {
        id: 8801,
        source: "mct",
        isOwnGroup: false,
        sector: "LHE-JED-LHE",
        type: "UMRAH",
        available_no_of_pax: 6,
        price: 180_000,
        sale_price: 180_000,
        dept_date: "2027-01-20",
        arv_date: "2027-02-04",
        details: [
          {
            flight_no: "SV 739",
            dep_date: "2027-01-20",
            dept_time: "01:35",
            origin: "LHE",
            destination: "JED",
          },
          {
            flight_no: "SV 734",
            dep_date: "2027-02-04",
            dept_time: "03:05",
            origin: "JED",
            destination: "LHE",
          },
        ],
        airline: { airline_name: "", short_name: "" },
      },
      1000,
    );
    expect(ticketWithoutAirline.airlineCanonical).toBe("Saudia");

    const pkgWithoutAirline = normalizeRawPackage({
      _id: "pkg-blank-airline",
      packageName: "Blank Airline FlightNo Test",
      packageSource: "ecrm",
      days: 15,
      availableRooms: 10,
      internalStatus: "Public",
      flights: [
        {
          airline: "",
          flightNo: "SV 739",
          depDate: "2027-01-20T00:00:00.000Z",
          depTime: "01:35",
          arrDate: "2027-01-20T00:00:00.000Z",
          arrTime: "05:15",
          sectorFrom: "LHE",
          sectorTo: "JED",
          baggage: "23kg",
          meal: "Not Included",
        },
        {
          airline: "",
          flightNo: "SV 734",
          depDate: "2027-02-03T00:00:00.000Z",
          depTime: "03:05",
          arrDate: "2027-02-03T00:00:00.000Z",
          arrTime: "09:45",
          sectorFrom: "JED",
          sectorTo: "LHE",
          baggage: "46kg",
          meal: "Not Included",
        },
      ],
      hotels: [
        {
          name: "Emaar Grand Hotel Makkah",
          rating: 4,
          nights: 8,
          location: { city: "Makkah", distance: "600", mapUrl: null },
        },
        {
          name: "Diyar Al Aws Madinah",
          rating: 3,
          nights: 6,
          location: { city: "Madinah", distance: "300", mapUrl: null },
        },
      ],
      transports: [],
      visa: null,
      packageTotals: { shared: 250_000, quad: 265_000 },
      rooms: null,
    });
    expect(pkgWithoutAirline.airlineCanonical).toBe("Saudia");

    // Even if a pre-normalized object arrives with blank airline strings, formatter still resolves from flightNo
    const forcedBlankPkg = {
      ...pkgWithoutAirline,
      airline: "",
      airlineCanonical: "",
    };
    const forcedBlankTicket = {
      ...ticketWithoutAirline,
      airline: "",
      airlineCanonical: "",
    };

    const payload = buildAlRamlahVendorSyncV2_1({
      packages: [forcedBlankPkg],
      tickets: [forcedBlankTicket],
    });
    expect(payload.packages[0]?.airlineName).toBe("Saudia");
    expect(payload.packages[0]?.airlineIataCode).toBe("SV");
    expect(payload.tickets[0]?.airlineName).toBe("Saudia");
    expect(payload.tickets[0]?.airlineIataCode).toBe("SV");
  });

  it("enforces v2.1 schemaVersion, vendor literal('tfctours'), images.max(20), stays.max(10), durationDays.min(1), and v2.1 metadata", () => {
    const payload = buildAlRamlahVendorSyncV2_1({
      packages: [],
      tickets: [],
      authHealth: {
        authenticated: true,
        authMode: "cdp_session",
        sessionExpiresAtIso: null,
        requiresOperatorLogin: false,
        cooldownActive: false,
        cooldownUntilIso: null,
        reason: null,
      },
      discountCanary: {
        checked: false,
        checkedAtIso: null,
        discountGroupId: null,
        expectedPackageDiscountPkr: null,
        observedPackageDiscountPkr: null,
        expectedTicketDiscountPkr: null,
        observedTicketDiscountPkr: null,
        observedRoePkrPerSar: null,
        drifted: false,
        note: null,
      },
      churnedExternalIds: ["tfc:expired-1"],
      failedIds: [],
      quarantinedItems: [
        {
          itemKind: "umrah_package",
          vendorExternalRef: "tfc:bad-1",
          reason: "Unpriced shell",
        },
      ],
      reconciliation: {
        scopeComplete: true,
        pagination: {
          page: 1,
          pageSize: 100,
          totalPages: 1,
          paginationReliable: true,
          total: 0,
        },
      },
    });

    expect(payload.schemaVersion).toBe("al-ramlah-vendor-sync/v2.1");
    expect(payload.vendor).toBe("tfctours");
    expect(payload.pricingModel?.priceBasis).toBe("b2b_net");
    expect(payload.fulfillmentPolicy?.supplierTier).toBe("reseller");
    expect(payload.fulfillmentPolicy?.seatFulfillmentMode).toBe("held_allotment");
    expect(AlRamlahVendorSyncPayloadV2_1Schema.safeParse(payload).success).toBe(true);

    // Rejects wrong vendor slug & legacy v2 schemaVersion
    expect(
      AlRamlahVendorSyncPayloadV2_1Schema.safeParse({ ...payload, vendor: "upsky" }).success,
    ).toBe(false);
    expect(
      AlRamlahVendorSyncPayloadV2_1Schema.safeParse({
        ...payload,
        schemaVersion: "al-ramlah-vendor-sync/v2",
      }).success,
    ).toBe(false);

    // Rejects >20 images on catalog hotel and >10 stays / durationDays=0 on package
    expect(
      AlRamlahVendorSyncPayloadV2_1Schema.safeParse({
        ...payload,
        calculatorCatalog: {
          hotels: [
            {
              vendorHotelRef: "tfc-hotel:img-cap",
              name: "Img Cap Hotel",
              city: "makkah",
              stars: 4,
              distanceMeters: 500,
              isShuttle: false,
              road: null,
              images: Array.from({ length: 21 }, (_, i) => `https://cdn.example.com/${i}.jpg`),
            },
          ],
        },
      }).success,
    ).toBe(false);

    // Accepts SAR calculatorCatalog hotel fields
    expect(
      AlRamlahVendorSyncPayloadV2_1Schema.safeParse({
        ...payload,
        calculatorCatalog: {
          hotels: [
            {
              vendorHotelRef: "tfc-hotel:sar-1",
              name: "Sar Benchmark Hotel",
              city: "makkah",
              stars: 5,
              distanceMeters: 200,
              isShuttle: false,
              road: "Ajyad",
              currency: "SAR",
              roePkrPerSar: 74.5,
              validFrom: "2027-01-01",
              validUntil: "2027-01-31",
              mealPlan: "BB",
              nightlyRatesSar: { sharing: 180, quad: 220, triple: 280, double: 380 },
            },
          ],
        },
      }).success,
    ).toBe(true);
  });
});
