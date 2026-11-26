import type { NormalizedUmrahPackage } from "../domain/ranking.js";
import { stripSupplierBranding } from "./whatsapp-quote.js";

export interface AlRamlahStudioExportV1 {
  schemaVersion: "al-ramlah-studio/v1";
  agency: {
    name: string;
    arabicName: string;
    phonePrimary: string;
    phoneSecondary: string;
    website: string;
  };
  exportedAtIso: string;
  packages: {
    refId: string;
    title: string;
    days: number;
    departureDate: string | null;
    returnDate: string | null;
    sector: string;
    airline: string;
    makkahHotel: string | null;
    makkahNights: number;
    makkahDistanceMeters: number | null;
    madinahHotel: string | null;
    madinahNights: number;
    madinahDistanceMeters: number | null;
    visaIncluded: boolean;
    retailPricesPkr: {
      sharing: number | null;
      quint: number | null;
      quad: number | null;
      triple: number | null;
      double: number | null;
    };
  }[];
}

export function buildAlRamlahStudioExport(
  packages: NormalizedUmrahPackage[],
): AlRamlahStudioExportV1 {
  return {
    schemaVersion: "al-ramlah-studio/v1",
    agency: {
      name: "Al Ramlah Travels",
      arabicName: "سفريات الرملة",
      phonePrimary: "+92 327 4029701",
      phoneSecondary: "+92 319 0462638",
      website: "https://alramlahtravels.com",
    },
    exportedAtIso: new Date().toISOString(),
    packages: packages.map((pkg, idx) => ({
      refId: `ART-${idx + 1}`,
      title: `${pkg.days} Days Umrah Package (${pkg.sectorPattern || "Return"})`,
      days: pkg.days,
      departureDate: pkg.departureDate,
      returnDate: pkg.returnDate,
      sector: pkg.sectorPattern,
      airline: pkg.airlineCanonical || pkg.airline,
      makkahHotel: pkg.makkahHotel ? stripSupplierBranding(pkg.makkahHotel.name) : null,
      makkahNights: pkg.makkahNights,
      makkahDistanceMeters: pkg.makkahHotel?.distanceMeters ?? null,
      madinahHotel: pkg.madinahHotel ? stripSupplierBranding(pkg.madinahHotel.name) : null,
      madinahNights: pkg.madinahNights,
      madinahDistanceMeters: pkg.madinahHotel?.distanceMeters ?? null,
      visaIncluded: pkg.visaIncluded,
      retailPricesPkr: {
        sharing: pkg.roomRates.sharing.retailPkr,
        quint: pkg.roomRates.quint.retailPkr,
        quad: pkg.roomRates.quad.retailPkr,
        triple: pkg.roomRates.triple.retailPkr,
        double: pkg.roomRates.double.retailPkr,
      },
    })),
  };
}
