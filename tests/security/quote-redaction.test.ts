import { describe, expect, it } from "vitest";
import { buildAlRamlahStudioExport } from "../../src/formatters/alramlah-studio.js";
import { formatAlRamlahWhatsAppQuote } from "../../src/formatters/whatsapp-quote.js";
import { normalizeRawPackage } from "../../src/site/packages.js";

describe("Client-Facing Quote & Studio Redaction (Spec 0008, CONST-SEC-03)", () => {
  const pkg = normalizeRawPackage(
    {
      _id: "pkg-797",
      packageName: "TFC 797",
      packageSource: "local-db",
      days: 20,
      availableRooms: 40,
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
      hotels: [
        {
          name: "RAWAFED AL ASIMAH MAKKAH",
          rating: 3,
          checkIn: "2026-12-04T00:00:00.000Z",
          checkOut: "2026-12-10T00:00:00.000Z",
          nights: 6,
          location: { city: "Makkah", distance: "1500", mapUrl: null },
        },
      ],
      transports: [{ route: "JED-MAK-MED-MAK-JED", transportType: "Bus" }],
      visa: { visaType: "01 PAX", withTransport: false },
      packageTotals: {
        double: 330000,
        triple: 310000,
        quad: 284000,
        shared: 277000,
        quint: 0,
        childWithoutBed: 0,
        infant: 0,
        incentive: 5000,
      },
      rooms: null,
    },
    { markupPkr: 15000 },
  );

  it("covers: AC-1 — strips wholesale net costs, incentives, and all TFC supplier identifiers from WhatsApp quote", () => {
    const quote = formatAlRamlahWhatsAppQuote([pkg], {
      pilgrimName: "Haji Bilal",
      customNote: "Sourced via The Flight Centre groups.tfctours.com",
    });

    expect(quote).toContain("Al Ramlah Travels");
    expect(quote).toContain("+92 327 4029701");
    expect(quote).toContain("PKR 287,000"); // 277k - 5k incentive + 15k markup
    expect(quote).toContain("\n\n"); // preserves WhatsApp paragraph breaks
    expect(quote).not.toMatch(/tfctours|the flight centre|tfc 797|272,000|tfcNetPkr|incentive/i);
  });

  it("covers: AC-2 — emits al-ramlah-studio/v1 with strictly retail PKR fields", () => {
    const exported = buildAlRamlahStudioExport([pkg]);
    const raw = JSON.stringify(exported);
    expect(exported.schemaVersion).toBe("al-ramlah-studio/v1");
    expect(exported.packages[0]?.retailPricesPkr.sharing).toBe(287000);
    expect(exported.packages[0]?.retailPricesPkr.quint).toBeNull();
    expect(raw).not.toMatch(/tfcNetPkr|incentive|tfctours|the flight centre/i);
  });
});
