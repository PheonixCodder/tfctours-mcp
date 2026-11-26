import { describe, expect, it } from "vitest";
import {
  normalizeAirlineName,
  normalizeAirportCode,
  normalizeGroupCategory,
} from "../../src/domain/aliases.js";
import {
  applyAlRamlahMarkup,
  computeFamilyPricing,
  normalizeTfcNetPkr,
} from "../../src/domain/pricing.js";
import { filterAndRankPackages } from "../../src/domain/ranking.js";
import { normalizeRawPackage } from "../../src/site/packages.js";
import { normalizeGroupTicket } from "../../src/site/tickets.js";

const SAMPLE_RAW_PACKAGE = {
  _id: "pkg-798",
  packageName: "TFC 798",
  packageSource: "local-db",
  days: 20,
  availableRooms: 25,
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
      rating: 3,
      checkIn: "2026-12-04T00:00:00.000Z",
      checkOut: "2026-12-10T00:00:00.000Z",
      nights: 6,
      location: { city: "Makkah", distance: "500", mapUrl: null },
    },
    {
      name: "NOZOL FALAH AWALI (500-600 METER)",
      rating: 3,
      checkIn: "2026-12-10T00:00:00.000Z",
      checkOut: "2026-12-18T00:00:00.000Z",
      nights: 8,
      location: { city: "Madinah", distance: "600", mapUrl: null },
    },
    {
      name: "AL JUHANI AJYAD (500-550 M) MAKKAH",
      rating: 3,
      checkIn: "2026-12-18T00:00:00.000Z",
      checkOut: "2026-12-24T00:00:00.000Z",
      nights: 6,
      location: { city: "Makkah", distance: "500", mapUrl: null },
    },
  ],
  transports: [{ route: "JED-MAK-MED-MAK-JED", transportType: "Bus" }],
  visa: { visaType: "01 PAX", withTransport: false },
  packageTotals: {
    double: 420000,
    triple: 365000,
    quad: 327000,
    shared: 312000,
    quint: 0,
    childWithoutBed: 0,
    infant: 0,
    incentive: 5000,
  },
  rooms: null,
};

describe("Domain Pricing, Family Math, Aliases & Ranking (Specs 0003-0004)", () => {
  it("covers: AC-1 — normalizes aliases and preserves 0/null tiers as On Request without adding markup", () => {
    expect(normalizeAirportCode("Lahore")).toBe("LHE");
    expect(normalizeAirlineName("Saudia Airlnes")).toBe("Saudia");
    expect(normalizeGroupCategory("KSA ONEWAY")).toBe("KSA");

    expect(normalizeTfcNetPkr(312000, 5000)).toBe(307000);
    expect(applyAlRamlahMarkup(0, { markupPkr: 15000 })).toEqual({
      tfcNetPkr: null,
      retailPkr: null,
      onRequest: true,
    });
    expect(applyAlRamlahMarkup(307000, { markupPkr: 10000 })).toEqual({
      tfcNetPkr: 307000,
      retailPkr: 317000,
      onRequest: false,
    });
  });

  it("covers: AC-2 — computes Haramain family seat/bed math and multi-segment Makkah/Madinah nights", () => {
    const pkg = normalizeRawPackage(
      SAMPLE_RAW_PACKAGE,
      { markupPkr: 10000 },
      { adults: 2, childrenWithBed: 1, childrenWithoutBed: 1, infants: 1 },
      "quad",
    );
    expect(pkg.airlineCanonical).toBe("Saudia");
    expect(pkg.makkahNights).toBe(12);
    expect(pkg.madinahNights).toBe(8);
    expect(pkg.roomRates.quint.onRequest).toBe(true);
    expect(pkg.roomRates.quad.tfcNetPkr).toBe(322000);
    expect(pkg.roomRates.quad.retailPkr).toBe(332000);

    const fam = computeFamilyPricing({
      roomType: "quad",
      adultNetPkr: 322000,
      childWithoutBedNetPkr: null,
      infantNetPkr: null,
      party: { adults: 2, childrenWithBed: 1, childrenWithoutBed: 1, infants: 1 },
      markup: { markupPkr: 10000 },
    });
    expect(fam.billableSeats).toBe(4);
    expect(fam.totalRetailPkr).toBe(3 * 332000);
    expect(fam.hasOnRequestComponents).toBe(true);
  });

  it("covers: AC-1 — filters packages by distance bands and normalizes group tickets", () => {
    const pkg = normalizeRawPackage(SAMPLE_RAW_PACKAGE, { markupPkr: 5000 });
    const { matches } = filterAndRankPackages([pkg], {
      gateway: "LHE",
      airline: "Saudia",
      distanceBandsMeters: [500, 600, 800],
      excludeShuttle: true,
      roomTypes: ["sharing"],
      maxBudgetPkr: 320000,
    });
    expect(matches).toHaveLength(1);
    expect(matches[0]?.distanceBand).toBe("<=500m");

    const ticket = normalizeGroupTicket(
      {
        id: 12116,
        source: "mct",
        isOwnGroup: false,
        sector: "LHE-JED-LHE",
        sectorKey: "LHE-JED-LHE",
        type: "UMRAH",
        available_no_of_pax: 4,
        price: 182000,
        sale_price: 182000,
        childPrice: 0,
        infantPrice: 0,
        baggage: "30+7",
        meal: "Yes",
        pnr: "TEST12",
        dept_date: "2026-12-30",
        arv_date: "2027-01-20",
        details: [
          {
            flight_no: "PK 759",
            dep_date: "2026-12-30",
            dept_time: "16:20:00",
            origin: "LAHORE",
            destination: "JEDDAH",
          },
        ],
        airline: { airline_name: "Pakistan International Airlines", short_name: "PK" },
      },
      1000,
      { markupPkr: 5000 },
    );
    expect(ticket.airlineCanonical).toBe("PIA");
    expect(ticket.origin).toBe("LHE");
    expect(ticket.destination).toBe("JED");
    expect(ticket.adultRetailPkr).toBe(187000);
  });
});
