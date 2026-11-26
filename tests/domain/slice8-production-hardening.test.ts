import { describe, expect, it } from "vitest";
import {
  classifyTimeWindow,
  computeMixedRoomPricing,
  applyAlRamlahMarkup,
} from "../../src/domain/pricing.js";
import {
  filterAndRankPackages,
  groupPackagesByFlight,
  weekdayOfIsoDate,
} from "../../src/domain/ranking.js";
import { formatAlRamlahTicketWhatsAppQuote } from "../../src/formatters/whatsapp-quote.js";
import { selectRoomOption } from "../../src/site/calculators.js";
import { normalizeRawPackage } from "../../src/site/packages.js";
import {
  normalizeOwnGroupTicket,
  parseDirectionalBaggageKg,
} from "../../src/site/tickets.js";

describe("Slice 8 Production Hardening & Query Intelligence Parity (Spec 0009)", () => {
  it("covers: AC-1 — normalizes TFC own group blocks with B2B Adult/Child/Infant fares and directional baggage", () => {
    const own = normalizeOwnGroupTicket(
      {
        _id: "6b07dd234d15207003a20da4",
        sector: "LHE-JED-LHE",
        airline: "Saudia Airlnes",
        groupCategory: "Umrah Groups",
        groupType: "Umrah Groups",
        groupName: "Saudia Airlnes-LHE-JED-LHE",
        totalSeats: 30,
        totalSeatsAfterPartial: 28,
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
        price: {
          sellingAdultPriceB2B: 175000,
          sellingChildPriceB2B: 155000,
          sellingInfantPriceB2B: 35000,
          buyingAdultPrice: 170000,
        },
      },
      1000,
      { markupPkr: 5000 },
    );

    expect(own.isOwnGroup).toBe(true);
    expect(own.airlineCanonical).toBe("Saudia");
    expect(own.seatsAvailable).toBe(28);
    expect(own.adultNetPkr).toBe(175000);
    expect(own.adultRetailPkr).toBe(180000);
    expect(own.childNetPkr).toBe(155000);
    expect(own.childRetailPkr).toBe(160000);
    expect(own.infantNetPkr).toBe(35000);
    expect(own.outboundBaggageKg).toBe(23);
    expect(own.returnBaggageKg).toBe(46);
    expect(own.mealIncluded).toBe(true);

    expect(parseDirectionalBaggageKg("25+07 30+07")).toEqual({
      outboundKg: 25,
      returnKg: 30,
    });
  });

  it("covers: AC-2 — selects Sharing vs Standard Seprate Room deterministically in Umrah Calculator", () => {
    const options = [
      { name: "Standard Seprate Room", sellingPricePerNight: 26642, capacity: 4 },
      { name: "Sharing", sellingPricePerNight: 5313, capacity: 1 },
    ];
    expect(selectRoomOption(options, "sharing")?.name).toBe("Sharing");
    expect(selectRoomOption(options, "sharing")?.sellingPricePerNight).toBe(5313);
    expect(selectRoomOption(options, "separate")?.name).toBe("Standard Seprate Room");
    expect(selectRoomOption(options, "separate")?.sellingPricePerNight).toBe(26642);
  });

  it("covers: AC-3 — supports split-room allocations, directional baggage, weekdays, time windows & flight grouping", () => {
    const roomRates = {
      sharing: applyAlRamlahMarkup(280000, { markupPkr: 10000 }),
      quint: applyAlRamlahMarkup(0, { markupPkr: 10000 }),
      quad: applyAlRamlahMarkup(300000, { markupPkr: 10000 }),
      triple: applyAlRamlahMarkup(320000, { markupPkr: 10000 }),
      double: applyAlRamlahMarkup(360000, { markupPkr: 10000 }),
    };

    const mixed = computeMixedRoomPricing(roomRates, [
      { roomType: "triple", persons: 3 },
      { roomType: "double", persons: 2 },
    ]);
    expect(mixed.totalPersons).toBe(5);
    expect(mixed.totalRetailPkr).toBe(3 * 330000 + 2 * 370000);

    expect(weekdayOfIsoDate("2026-12-04")).toBe("Fri");
    expect(classifyTimeWindow("11:25")).toBe("morning");
    expect(classifyTimeWindow("23:55")).toBe("night");

    const pkg = normalizeRawPackage(
      {
        _id: "pkg-1",
        packageName: "TFC 800",
        packageSource: "local-db",
        days: 20,
        availableRooms: 20,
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
            arrTime: "20:55",
            sectorFrom: "JED",
            sectorTo: "LHE",
            baggage: "46kg",
            meal: "Yes",
          },
        ],
        hotels: [
          {
            name: "EMAAR AL KHAIR MAKKAH",
            rating: 3,
            checkIn: "2026-12-04T00:00:00.000Z",
            checkOut: "2026-12-16T00:00:00.000Z",
            nights: 12,
            location: { city: "Makkah", distance: "800", mapUrl: null },
          },
          {
            name: "DIYAR SAFA MADINAH",
            rating: 3,
            checkIn: "2026-12-16T00:00:00.000Z",
            checkOut: "2026-12-24T00:00:00.000Z",
            nights: 8,
            location: { city: "Madinah", distance: "700", mapUrl: null },
          },
        ],
        transports: [],
        visa: { visaType: "01 PAX", withTransport: false },
        packageTotals: {
          double: 320000,
          triple: 285000,
          quad: 257000,
          shared: 248000,
          quint: 0,
          childWithoutBed: 0,
          infant: 0,
          incentive: 0,
        },
        rooms: null,
      },
      { markupPkr: 10000 },
    );

    const { matches } = filterAndRankPackages([pkg], {
      gateways: ["LHE", "ISB"],
      airlines: ["Saudia"],
      departureWeekdays: ["Fri"],
      minOutboundBaggageKg: 23,
      minReturnBaggageKg: 46,
      departureTimeWindow: "morning",
      excludeLateNightReturn: true,
      madinahWalkingOnly: true,
      firstCity: "Makkah",
      minMakkahNights: 10,
      minMadinahNights: 8,
      roomTypes: ["sharing"],
    });
    expect(matches).toHaveLength(1);
    expect(groupPackagesByFlight(matches)).toHaveLength(1);
  });

  it("covers: AC-4 — formats wholesale- and supplier-redacted Group Ticket WhatsApp quotes", () => {
    const ticket = normalizeOwnGroupTicket(
      {
        _id: "6b07dd234d15207003a20da4",
        sector: "LHE-JED-LHE",
        airline: "Saudia Airlnes",
        groupCategory: "Umrah Groups",
        groupType: "Umrah Groups",
        groupName: "TFC 797",
        totalSeats: 15,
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
        price: {
          sellingAdultPriceB2B: 175000,
          sellingChildPriceB2B: 155000,
          sellingInfantPriceB2B: 35000,
          buyingAdultPrice: 170000,
        },
      },
      1000,
      { markupPkr: 5000 },
    );

    const quote = formatAlRamlahTicketWhatsAppQuote([ticket], {
      pilgrimName: "Tariq",
      customNote: "Sourced from The Flight Centre groups.tfctours.com",
    });
    expect(quote).toContain("Al Ramlah Travels");
    expect(quote).toContain("PKR 180,000");
    expect(quote).toContain("PKR 160,000");
    expect(quote).not.toMatch(/tfctours|the flight centre|175,000|170,000|tfc-own/i);
  });
});
