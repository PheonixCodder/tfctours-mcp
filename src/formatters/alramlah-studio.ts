import { createHash } from "node:crypto";
import { z } from "zod";
import { loadAlRamlahSyncConfig } from "../auth-vault.js";
import {
  GULF_AIRPORTS,
  KSA_AIRPORTS,
  UAE_AIRPORTS,
  buildFlightSectorSummary,
  cleanTfcHotelName,
  normalizeAirlineName,
  normalizeAirportCode,
  parseMealBoolean,
  resolveAirlineIataCode,
} from "../domain/aliases.js";

export { parseMealBoolean };
import { isShuttleHotel, parseDistanceMeters } from "../domain/pricing.js";
import type { NormalizedUmrahPackage } from "../domain/ranking.js";
import { logger } from "../logger.js";
import {
  diffIsoCalendarDays,
  getPktTodayIso,
  isValidIsoCalendarDate,
} from "../platform.js";
import {
  isPerPersonRoomOption,
  normalizeWholeRoomNightlyPkr,
} from "../site/calculators.js";
import type { NormalizedGroupTicket } from "../site/tickets.js";
import { stripSupplierBrandingToEmpty } from "./whatsapp-quote.js";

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
      makkahHotel: pkg.makkahHotel
        ? stripSupplierBrandingToEmpty(pkg.makkahHotel.name) || pkg.makkahHotel.name.trim()
        : null,
      makkahNights: pkg.makkahNights,
      makkahDistanceMeters: pkg.makkahHotel?.distanceMeters ?? null,
      madinahHotel: pkg.madinahHotel
        ? stripSupplierBrandingToEmpty(pkg.madinahHotel.name) || pkg.madinahHotel.name.trim()
        : null,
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

export const ALRAMLAH_VENDOR_SYNC_SCHEMA_VERSION = "al-ramlah-vendor-sync/v2.1" as const;

export const PositiveNetOrNullSchema = z.number().int().positive().nullable();
const NullablePositiveSarSchema = z.number().finite().positive().max(50_000_000).nullable();

const isoCalendarDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Format: YYYY-MM-DD")
  .refine(isValidIsoCalendarDate, "Must be a real Gregorian calendar date");

const nullableAirlineIataSchema = z
  .string()
  .trim()
  .min(2)
  .max(3)
  .regex(/^[A-Z0-9]{2,3}$/, "Airline code must be 2–3 uppercase alphanumeric characters")
  .nullable();

const iata3Schema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Must be a 3-letter uppercase IATA airport code");

const hhMmTimeSchema = z
  .string()
  .trim()
  .regex(/^\d{2}:\d{2}$/, "Format: HH:MM");

export const CitySequenceV2_1Schema = z.enum([
  "makkah_madinah",
  "madinah_makkah",
  "makkah_madinah_makkah",
  "madinah_makkah_madinah",
  "makkah_only",
  "madinah_only",
]);

export const AlRamlahVendorSyncAuthHealthV2_1Schema = z.object({
  authenticated: z.boolean(),
  authMode: z.enum([
    "none",
    "session_cookie",
    "bearer_jwt",
    "totp_seed",
    "totp_manual_24h",
    "cdp_session",
  ]),
  sessionExpiresAtIso: z.string().trim().min(1).nullable(),
  requiresOperatorLogin: z.boolean(),
  cooldownActive: z.boolean(),
  cooldownUntilIso: z.string().trim().min(1).nullable(),
  reason: z.string().trim().max(300).nullable(),
});

export const AlRamlahVendorSyncPricingModelV2_1Schema = z.object({
  priceBasis: z.enum(["b2b_net", "commission_gross", "public_retail"]),
  supportsCommissionDeduction: z.boolean(),
  commissionAppliedPkr: z.number().finite().min(0).max(500_000),
  portalMarkupDetectedPkr: z.number().finite().nullable(),
  portalMarkupStrippedPkr: z.number().finite().nullable(),
  preDeductedDiscountPkr: z.number().finite().nullable(),
});

export const AlRamlahVendorSyncFulfillmentPolicyV2_1Schema = z.object({
  supplierTier: z.enum(["direct", "consolidator", "reseller"]),
  seatFulfillmentMode: z.enum(["held_allotment", "prepaid_unheld", "on_request"]),
  holdTtlMinutes: z.number().int().min(0).max(43_200).nullable(),
  bankSettlementReady: z.boolean(),
  warnings: z.array(z.string().trim().min(1).max(300)).max(50),
});

export const AlRamlahVendorSyncDiscountCanaryV2_1Schema = z.object({
  checked: z.boolean(),
  checkedAtIso: z.string().trim().min(1).nullable(),
  discountGroupId: z.string().trim().max(160).nullable(),
  expectedPackageDiscountPkr: z.number().finite().nullable(),
  observedPackageDiscountPkr: z.number().finite().nullable(),
  expectedTicketDiscountPkr: z.number().finite().nullable(),
  observedTicketDiscountPkr: z.number().finite().nullable(),
  observedRoePkrPerSar: z.number().finite().positive().nullable(),
  drifted: z.boolean(),
  note: z.string().trim().max(300).nullable(),
});

export const AlRamlahVendorSyncFlightSegmentV2_1Schema = z.object({
  leg: z.number().int().min(1).max(6),
  carrierIata: nullableAirlineIataSchema,
  flightNumber: z.string().trim().min(1).max(32),
  originCode: iata3Schema,
  destinationCode: iata3Schema,
  departureDate: isoCalendarDateSchema,
  departureTime: hhMmTimeSchema.nullable(),
  arrivalDate: isoCalendarDateSchema.nullable(),
  arrivalTime: hhMmTimeSchema.nullable(),
  arrivesNextDay: z.boolean(),
  equipment: z.string().trim().max(64).nullable(),
});

export const AlRamlahVendorSyncRoomOccupancyRulesV2_1Schema = z.object({
  doubleMultiple: z.number().int().min(1).max(10).optional(),
  tripleMultiple: z.number().int().min(1).max(10).optional(),
  quadMultiple: z.number().int().min(1).max(10).optional(),
  quintMultiple: z.number().int().min(1).max(10).optional(),
});

export const AlRamlahVendorSyncQuarantinedItemV2_1Schema = z.object({
  itemKind: z.enum(["umrah_package", "group_ticket", "catalog_rate"]),
  vendorExternalRef: z.string().trim().min(1).max(160),
  reason: z.string().trim().min(1).max(300),
});

export const AlRamlahVendorSyncHotelV2Schema = z.object({
  name: z.string().trim().min(1).max(160),
  stars: z.number().finite().min(0).max(7).nullable(),
  distanceMeters: z.number().int().min(0).max(50_000).nullable(),
  isShuttle: z.boolean(),
  road: z.string().trim().max(160).nullable(),
  orSimilar: z.boolean().optional(),
  googleMapsUrl: z.string().trim().max(2048).nullable().optional(),
  latitude: z.number().finite().min(-90).max(90).nullable().optional(),
  longitude: z.number().finite().min(-180).max(180).nullable().optional(),
  vendorHotelRef: z.string().trim().min(1).max(160).optional(),
});

export const AlRamlahVendorSyncStayLegV2Schema = z.object({
  leg: z.number().int().min(1).max(10),
  city: z.enum(["makkah", "madinah"]),
  hotelName: z.string().trim().min(1).max(160),
  vendorHotelRef: z.string().trim().max(160).nullable().optional(),
  stars: z.number().finite().min(0).max(7).nullable().optional(),
  distanceMeters: z.number().int().min(0).max(50_000).nullable().optional(),
  isShuttle: z.boolean().optional(),
  orSimilar: z.boolean().optional(),
  nights: z.number().int().min(0).max(90),
  checkInDate: isoCalendarDateSchema.nullable().optional(),
  checkOutDate: isoCalendarDateSchema.nullable().optional(),
  mealPlan: z.string().trim().max(64).nullable().optional(),
});

export const AlRamlahVendorSyncHotelOptionV2Schema = z.object({
  optionRef: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(240),
  makkahNights: z.number().int().min(0).max(90),
  madinahNights: z.number().int().min(0).max(90),
  makkahHotel: AlRamlahVendorSyncHotelV2Schema,
  madinahHotel: AlRamlahVendorSyncHotelV2Schema.nullable(),
  stays: z.array(AlRamlahVendorSyncStayLegV2Schema).max(10).optional(),
  hotelMealPlan: z.string().trim().max(64).nullable().optional(),
  upstreamRefs: z.record(z.string(), z.string()).optional(),
  trueNetPkr: z.object({
    sharing: PositiveNetOrNullSchema,
    quint: PositiveNetOrNullSchema,
    quad: PositiveNetOrNullSchema,
    triple: PositiveNetOrNullSchema,
    double: PositiveNetOrNullSchema,
    childWithoutBed: PositiveNetOrNullSchema,
    infant: PositiveNetOrNullSchema,
  }),
});

export const alRamlahVendorSyncPackageV2Schema = z
  .object({
    vendorExternalRef: z.string().trim().min(1).max(160),
    flightGroupKey: z.string().trim().min(1).max(160),
    upstreamSource: z.string().trim().max(64).nullable(),
    packageMode: z.enum(["with_flight", "land_only"]),
    isLandOnly: z.boolean().optional(),
    citySequence: CitySequenceV2_1Schema.optional(),
    title: z.string().trim().min(1).max(240),
    durationDays: z.number().int().min(1).max(120),
    makkahNights: z.number().int().min(0).max(90),
    madinahNights: z.number().int().min(0).max(90),
    gatewayCode: z.string().trim().min(2).max(8),
    arrivalAirportCode: z.string().trim().min(2).max(8),
    returnAirportCode: z.string().trim().min(2).max(8).nullable(),
    sectorSummary: z.string().trim().min(1).max(120),
    airlineName: z.string().trim().min(1).max(120),
    airlineIataCode: nullableAirlineIataSchema,
    outboundFlight: z
      .object({
        flightNumber: z.string().trim().min(1).max(32),
        departureDate: isoCalendarDateSchema,
        departureTime: z.string().trim().max(32).nullable(),
        arrivalTime: z.string().trim().max(32).nullable(),
        arrivesNextDay: z.boolean().optional(),
        baggage: z.string().trim().max(160).nullable(),
        mealIncluded: z.boolean().nullable(),
        isDirect: z.boolean(),
        stops: z.number().int().min(0).max(3).optional(),
        viaAirportCode: iata3Schema.nullable().optional(),
        segments: z.array(AlRamlahVendorSyncFlightSegmentV2_1Schema).max(6).optional(),
      })
      .nullable(),
    returnFlight: z
      .object({
        flightNumber: z.string().trim().min(1).max(32),
        departureDate: isoCalendarDateSchema,
        departureTime: z.string().trim().max(32).nullable(),
        arrivalTime: z.string().trim().max(32).nullable(),
        arrivesNextDay: z.boolean().optional(),
        baggage: z.string().trim().max(160).nullable(),
        segments: z.array(AlRamlahVendorSyncFlightSegmentV2_1Schema).max(6).optional(),
      })
      .nullable(),
    seatsAvailable: z.number().int().min(0).max(2000),
    seatsPlus: z.boolean().optional(),
    seatsEstimated: z.boolean().optional(),
    makkahHotel: AlRamlahVendorSyncHotelV2Schema,
    madinahHotel: AlRamlahVendorSyncHotelV2Schema.nullable(),
    stays: z.array(AlRamlahVendorSyncStayLegV2Schema).max(10).optional(),
    roomOccupancyRules: AlRamlahVendorSyncRoomOccupancyRulesV2_1Schema.optional(),
    hotelMealPlan: z.string().trim().max(64).nullable().optional(),
    includesVisa: z.boolean(),
    includesTransport: z.boolean(),
    includesZiyarat: z.boolean(),
    giftedInclusions: z
      .array(z.string().trim().min(1).max(160))
      .max(20)
      .optional(),
    upstreamRefs: z.record(z.string(), z.string()).optional(),
    trueNetPkr: z.object({
      sharing: PositiveNetOrNullSchema,
      quint: PositiveNetOrNullSchema,
      quad: PositiveNetOrNullSchema,
      triple: PositiveNetOrNullSchema,
      double: PositiveNetOrNullSchema,
      childWithoutBed: PositiveNetOrNullSchema,
      infant: PositiveNetOrNullSchema,
    }),
    hotelOptions: z.array(AlRamlahVendorSyncHotelOptionV2Schema).max(2000).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.outboundFlight &&
      data.returnFlight &&
      data.returnFlight.departureDate < data.outboundFlight.departureDate
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["returnFlight", "departureDate"],
        message: `returnFlight.departureDate (${data.returnFlight.departureDate}) must be >= outboundFlight.departureDate (${data.outboundFlight.departureDate})`,
      });
    }
  });

export const AlRamlahVendorSyncPackageV2Schema = alRamlahVendorSyncPackageV2Schema;
export const AlRamlahVendorSyncPackageV2_1Schema = alRamlahVendorSyncPackageV2Schema;

export const alRamlahVendorSyncTicketV2Schema = z
  .object({
    vendorExternalRef: z.string().trim().min(1).max(160),
    upstreamSource: z.string().trim().max(64).nullable(),
    category: z.enum(["umrah", "ksa_one_way", "uae_one_way", "gulf_other", "uk_other"]),
    isRoundTrip: z.boolean(),
    originCode: z.string().trim().min(2).max(8),
    destinationCode: z.string().trim().min(2).max(8),
    sector: z.string().trim().min(3).max(64),
    airlineName: z.string().trim().min(1).max(120),
    airlineIataCode: nullableAirlineIataSchema,
    outboundFlightNumber: z.string().trim().min(1).max(32),
    outboundDate: isoCalendarDateSchema,
    outboundTime: z.string().trim().max(16).nullable(),
    outboundArrivesNextDay: z.boolean().optional(),
    returnFlightNumber: z.string().trim().max(32).nullable(),
    returnDate: isoCalendarDateSchema.nullable(),
    returnTime: z.string().trim().max(16).nullable(),
    returnArrivesNextDay: z.boolean().optional(),
    isDirect: z.boolean().optional(),
    stops: z.number().int().min(0).max(3).optional(),
    viaAirportCode: iata3Schema.nullable().optional(),
    outboundSegments: z.array(AlRamlahVendorSyncFlightSegmentV2_1Schema).max(6).optional(),
    returnSegments: z.array(AlRamlahVendorSyncFlightSegmentV2_1Schema).max(6).optional(),
    baggage: z.string().trim().max(160).nullable(),
    outboundBaggageKg: z.number().int().min(0).max(200).nullable().optional(),
    returnBaggageKg: z.number().int().min(0).max(200).nullable().optional(),
    mealIncluded: z.boolean().nullable(),
    seatsAvailable: z.number().int().min(0).max(2000),
    seatsPlus: z.boolean().optional(),
    seatsEstimated: z.boolean().optional(),
    adultOnly: z.boolean().optional(),
    allowsChildren: z.boolean().optional(),
    allowsInfants: z.boolean().optional(),
    infantPolicy: z.enum(["priced", "on_call", "not_allowed"]).optional(),
    upstreamRefs: z.record(z.string(), z.string()).optional(),
    trueNetPkr: z.object({
      adult: z.number().int().positive(),
      child: PositiveNetOrNullSchema,
      infant: PositiveNetOrNullSchema,
    }),
  })
  .superRefine((data, ctx) => {
    if (data.originCode.trim().toUpperCase() === data.destinationCode.trim().toUpperCase()) {
      ctx.addIssue({
        code: "custom",
        path: ["destinationCode"],
        message: `destinationCode (${data.destinationCode}) must differ from originCode (${data.originCode})`,
      });
    }
    if (data.isRoundTrip && (!data.returnDate || data.returnDate.trim() === "")) {
      ctx.addIssue({
        code: "custom",
        path: ["returnDate"],
        message: "returnDate is required for round-trip tickets",
      });
    }
    if (data.returnDate && data.returnDate < data.outboundDate) {
      ctx.addIssue({
        code: "custom",
        path: ["returnDate"],
        message: `returnDate (${data.returnDate}) must be >= outboundDate (${data.outboundDate})`,
      });
    }
  });

export const AlRamlahVendorSyncTicketV2Schema = alRamlahVendorSyncTicketV2Schema;
export const AlRamlahVendorSyncTicketV2_1Schema = alRamlahVendorSyncTicketV2Schema;

export const AlRamlahVendorSyncCatalogHotelV2Schema = z.object({
  vendorHotelRef: z.string().trim().min(1).max(160),
  name: z.string().trim().min(1).max(160),
  city: z.enum(["makkah", "madinah"]),
  stars: z.number().finite().min(0).max(7).nullable(),
  distanceMeters: z.number().int().min(0).max(50_000).nullable(),
  isShuttle: z.boolean(),
  road: z.string().trim().max(160).nullable(),
  orSimilar: z.boolean().optional(),
  googleMapsUrl: z.string().trim().max(2048).nullable().optional(),
  latitude: z.number().finite().min(-90).max(90).nullable().optional(),
  longitude: z.number().finite().min(-180).max(180).nullable().optional(),
  images: z.array(z.string().trim().min(1).max(2048)).max(20).optional(),
  sharingNetNightlyPkr: PositiveNetOrNullSchema.optional(),
  privateRoomNetNightlyPkr: PositiveNetOrNullSchema.optional(),
  currency: z.enum(["PKR", "SAR"]).optional(),
  roePkrPerSar: z.number().finite().positive().nullable().optional(),
  validFrom: isoCalendarDateSchema.nullable().optional(),
  validUntil: isoCalendarDateSchema.nullable().optional(),
  mealPlan: z.string().trim().max(64).nullable().optional(),
  nightlyRatesSar: z
    .object({
      sharing: NullablePositiveSarSchema.optional(),
      quint: NullablePositiveSarSchema.optional(),
      quad: NullablePositiveSarSchema.optional(),
      triple: NullablePositiveSarSchema.optional(),
      double: NullablePositiveSarSchema.optional(),
      room: NullablePositiveSarSchema.optional(),
      hexa: NullablePositiveSarSchema.optional(),
    })
    .optional(),
});

export const AlRamlahVendorSyncCatalogVisaV2Schema = z.object({
  vendorVisaRef: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(200),
  includesTransport: z.boolean(),
  adultNetPkr: z.number().positive(),
  childNetPkr: PositiveNetOrNullSchema,
  infantNetPkr: PositiveNetOrNullSchema,
  currency: z.enum(["PKR", "SAR"]).optional(),
  roePkrPerSar: z.number().finite().positive().nullable().optional(),
  validFrom: isoCalendarDateSchema.nullable().optional(),
  validUntil: isoCalendarDateSchema.nullable().optional(),
  adultNetSar: NullablePositiveSarSchema.optional(),
  childNetSar: NullablePositiveSarSchema.optional(),
  infantNetSar: NullablePositiveSarSchema.optional(),
});

export const AlRamlahVendorSyncCatalogTransportV2Schema = z.object({
  vendorTransportRef: z.string().trim().min(1).max(160),
  vehicle: z.string().trim().min(1).max(160),
  route: z.string().trim().min(1).max(240),
  netPkr: z.number().positive(),
  currency: z.enum(["PKR", "SAR"]).optional(),
  roePkrPerSar: z.number().finite().positive().nullable().optional(),
  validFrom: isoCalendarDateSchema.nullable().optional(),
  validUntil: isoCalendarDateSchema.nullable().optional(),
  netSar: NullablePositiveSarSchema.optional(),
});

export const AlRamlahVendorSyncCalculatorCatalogV2Schema = z.object({
  hotels: z.array(AlRamlahVendorSyncCatalogHotelV2Schema).max(1000).optional(),
  visas: z.array(AlRamlahVendorSyncCatalogVisaV2Schema).max(100).optional(),
  transports: z.array(AlRamlahVendorSyncCatalogTransportV2Schema).max(500).optional(),
});

export const AlRamlahVendorSyncPortalMetaV2Schema = z.object({
  portalMarkupStrippedPkr: z.number().finite().optional(),
  portalMarkupDetectedPkr: z.number().finite().optional(),
  commissionAppliedPkr: z.number().finite().min(0).max(500_000).optional(),
  upskyCommissionAppliedPkr: z.number().finite().optional(),
  priceBasis: z
    .enum(["b2b_net", "commission_gross", "public_retail"])
    .optional(),
  warnings: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
});

export const AlRamlahVendorSyncReconciliationPaginationV2_1Schema = z.object({
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  totalPages: z.number().int().min(0).nullable(),
  paginationReliable: z.boolean(),
  total: z.number().int().min(0).nullable(),
});

export const AlRamlahVendorSyncReconciliationV2Schema = z.object({
  activePackageRefs: z
    .array(z.string().trim().min(1).max(160))
    .max(10_000)
    .optional(),
  activeTicketRefs: z
    .array(z.string().trim().min(1).max(160))
    .max(20_000)
    .optional(),
  scopeComplete: z.boolean().optional(),
  reconcileWithFlight: z.boolean().optional(),
  reconcileLandOnly: z.boolean().optional(),
  reconcileTickets: z.boolean().optional(),
  pagination: AlRamlahVendorSyncReconciliationPaginationV2_1Schema.optional(),
});

export const alRamlahVendorSyncPayloadV2_1Schema = z.object({
  schemaVersion: z.literal(ALRAMLAH_VENDOR_SYNC_SCHEMA_VERSION),
  vendor: z.literal("tfctours"),
  exportedAtIso: z.string().min(10),
  authHealth: AlRamlahVendorSyncAuthHealthV2_1Schema.optional(),
  pricingModel: AlRamlahVendorSyncPricingModelV2_1Schema.optional(),
  fulfillmentPolicy: AlRamlahVendorSyncFulfillmentPolicyV2_1Schema.optional(),
  discountCanary: AlRamlahVendorSyncDiscountCanaryV2_1Schema.optional(),
  portalMeta: AlRamlahVendorSyncPortalMetaV2Schema.optional(),
  packages: z.array(alRamlahVendorSyncPackageV2Schema),
  tickets: z.array(alRamlahVendorSyncTicketV2Schema),
  calculatorCatalog: AlRamlahVendorSyncCalculatorCatalogV2Schema.optional(),
  reconciliation: AlRamlahVendorSyncReconciliationV2Schema.optional(),
  churnedExternalIds: z.array(z.string().trim().min(1).max(160)).max(5000).optional(),
  failedIds: z.array(z.string().trim().min(1).max(160)).max(5000).optional(),
  quarantineWarnings: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
  quarantinedItems: z.array(AlRamlahVendorSyncQuarantinedItemV2_1Schema).max(200).optional(),
});

export const alRamlahVendorSyncPayloadV2Schema = alRamlahVendorSyncPayloadV2_1Schema;
export const AlRamlahVendorSyncPayloadV2Schema = alRamlahVendorSyncPayloadV2_1Schema;
export const AlRamlahVendorSyncPayloadV2_1Schema = alRamlahVendorSyncPayloadV2_1Schema;

export type AlRamlahVendorSyncAuthHealthV2_1 = z.infer<
  typeof AlRamlahVendorSyncAuthHealthV2_1Schema
>;
export type AlRamlahVendorSyncPricingModelV2_1 = z.infer<
  typeof AlRamlahVendorSyncPricingModelV2_1Schema
>;
export type AlRamlahVendorSyncFulfillmentPolicyV2_1 = z.infer<
  typeof AlRamlahVendorSyncFulfillmentPolicyV2_1Schema
>;
export type AlRamlahVendorSyncDiscountCanaryV2_1 = z.infer<
  typeof AlRamlahVendorSyncDiscountCanaryV2_1Schema
>;
export type AlRamlahVendorSyncFlightSegmentV2_1 = z.infer<
  typeof AlRamlahVendorSyncFlightSegmentV2_1Schema
>;
export type AlRamlahVendorSyncHotelV2 = z.infer<typeof AlRamlahVendorSyncHotelV2Schema>;
export type AlRamlahVendorSyncStayLegV2 = z.infer<typeof AlRamlahVendorSyncStayLegV2Schema>;
export type AlRamlahVendorSyncHotelOptionV2 = z.infer<
  typeof AlRamlahVendorSyncHotelOptionV2Schema
>;
export type AlRamlahVendorSyncCalculatorCatalogV2 = z.infer<
  typeof AlRamlahVendorSyncCalculatorCatalogV2Schema
>;
export type AlRamlahVendorSyncPortalMetaV2 = z.infer<
  typeof AlRamlahVendorSyncPortalMetaV2Schema
>;
export type AlRamlahVendorSyncReconciliationV2 = z.infer<
  typeof AlRamlahVendorSyncReconciliationV2Schema
>;
export type AlRamlahVendorSyncPayloadV2_1 = z.infer<
  typeof alRamlahVendorSyncPayloadV2_1Schema
>;
export type AlRamlahVendorSyncPayloadV2 = AlRamlahVendorSyncPayloadV2_1;

const MIN_HOTEL_NIGHTLY_PKR = 500;

function positiveNetOrNull(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.round(value);
}

function nullableTrimmed(value: string | null | undefined, maxLen?: number): string | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return null;
  return maxLen !== undefined ? trimmed.slice(0, maxLen) : trimmed;
}

function slugifyRef(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "item";
}

function normalizeHhMmTime(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  const m = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m?.[1] || !m?.[2]) return null;
  const hh = Number.parseInt(m[1], 10);
  const mm = Number.parseInt(m[2], 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function inferTfcCitySequence(
  stays: readonly AlRamlahVendorSyncStayLegV2[],
  makkahNights: number,
  madinahNights: number,
): z.infer<typeof CitySequenceV2_1Schema> | undefined {
  const cities = stays.map((s) => s.city);
  const collapsed: Array<"makkah" | "madinah"> = [];
  for (const c of cities) {
    if (collapsed[collapsed.length - 1] !== c) collapsed.push(c);
  }
  const key = collapsed.join("_");
  if (key === "makkah_madinah") return "makkah_madinah";
  if (key === "madinah_makkah") return "madinah_makkah";
  if (key === "makkah_madinah_makkah") return "makkah_madinah_makkah";
  if (key === "madinah_makkah_madinah") return "madinah_makkah_madinah";
  if (key === "makkah") return "makkah_only";
  if (key === "madinah") return "madinah_only";
  if (makkahNights > 0 && madinahNights > 0) return "makkah_madinah";
  if (makkahNights > 0) return "makkah_only";
  if (madinahNights > 0) return "madinah_only";
  return undefined;
}

function buildTfcFlightSegments(
  legs: ReadonlyArray<{
    flightNo: string;
    depDate: string | null;
    depTime: string | null;
    origin: string;
    destination: string;
    arrDate: string | null;
    arrTime: string | null;
  }>,
  fallbackCarrierIata: string | null,
): AlRamlahVendorSyncFlightSegmentV2_1[] | undefined {
  const segments: AlRamlahVendorSyncFlightSegmentV2_1[] = [];
  for (let i = 0; i < legs.length && segments.length < 6; i++) {
    const leg = legs[i]!;
    const originCode = normalizeAirportCode(leg.origin).toUpperCase();
    const destinationCode = normalizeAirportCode(leg.destination).toUpperCase();
    const departureDate = (leg.depDate ?? "").trim();
    if (
      !/^[A-Z]{3}$/.test(originCode) ||
      !/^[A-Z]{3}$/.test(destinationCode) ||
      !isValidIsoCalendarDate(departureDate)
    ) {
      continue;
    }
    const carrierIata =
      resolveAirlineIataCode(null, leg.flightNo, null) ?? fallbackCarrierIata;
    const departureTime = normalizeHhMmTime(leg.depTime);
    const arrivalTime = normalizeHhMmTime(leg.arrTime);
    const arrivalDate =
      leg.arrDate && isValidIsoCalendarDate(leg.arrDate.trim())
        ? leg.arrDate.trim()
        : null;
    const arrivesNextDay =
      Boolean(arrivalDate && arrivalDate > departureDate) ||
      Boolean(departureTime && arrivalTime && arrivalTime < departureTime);

    segments.push({
      leg: segments.length + 1,
      carrierIata:
        carrierIata && /^[A-Z0-9]{2,3}$/.test(carrierIata) ? carrierIata : null,
      flightNumber: (leg.flightNo.trim() || "TBC").slice(0, 32),
      originCode,
      destinationCode,
      departureDate,
      departureTime,
      arrivalDate,
      arrivalTime,
      arrivesNextDay,
      equipment: null,
    });
  }
  return segments.length > 0 ? segments : undefined;
}

function normalizeGoogleMapsUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed || trimmed.length > 2048) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
}

const ROAD_PATTERN =
  /\b(ajyad|ibrahim\s+(?:al\s+)?khalil|al\s+hijra(?:h)?|hijra(?:h)?|misfalah|aziziyah|jarwal|gazza|jabal\s+omar|markazi(?:y{1,2}a|a)h?|shubaika|kudai|awali)\b/i;

function extractHotelRoad(hotelName: string): string | null {
  const match = hotelName.match(ROAD_PATTERN);
  if (!match?.[1]) return null;
  return match[1]
    .trim()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function clampDistanceMeters(raw: number | null | undefined): number | null {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) return null;
  return Math.min(50_000, Math.max(0, Math.round(raw)));
}

function mapHotelForSync(
  hotel: {
    name: string;
    rating: number | null;
    distanceMeters: number | null;
    isShuttle: boolean;
    mapUrl?: string | null;
  },
  fallbackName = "Hotel TBC",
): AlRamlahVendorSyncHotelV2 {
  const road = extractHotelRoad(hotel.name);
  const distanceMeters = clampDistanceMeters(
    hotel.distanceMeters ?? parseDistanceMeters(hotel.name),
  );
  const shuttleFlag = Boolean(hotel.isShuttle) || isShuttleHotel(hotel.name, distanceMeters);
  const googleMapsUrl = normalizeGoogleMapsUrl(hotel.mapUrl);
  const cleaned =
    cleanTfcHotelName(hotel.name) ||
    stripSupplierBrandingToEmpty(hotel.name) ||
    hotel.name.trim() ||
    fallbackName;
  return {
    name: cleaned.slice(0, 160),
    stars:
      hotel.rating !== null &&
      Number.isFinite(hotel.rating) &&
      hotel.rating >= 0 &&
      hotel.rating <= 7
        ? hotel.rating
        : null,
    distanceMeters,
    isShuttle: shuttleFlag,
    road: road ? road.slice(0, 160) : null,
    ...(googleMapsUrl ? { googleMapsUrl } : {}),
  };
}

export function mapTicketSyncCategory(ticket: {
  isRoundTrip: boolean;
  destinationCode: string;
  category: string;
}): "umrah" | "ksa_one_way" | "uae_one_way" | "gulf_other" | "uk_other" {
  const dest = ticket.destinationCode.toUpperCase();
  if (ticket.isRoundTrip && (dest === "JED" || dest === "MED")) {
    return "umrah";
  }
  if (ticket.isRoundTrip && ticket.category === "UMRAH" && KSA_AIRPORTS.has(dest)) {
    return "umrah";
  }
  if (!ticket.isRoundTrip && KSA_AIRPORTS.has(dest)) {
    return "ksa_one_way";
  }
  if (!ticket.isRoundTrip && UAE_AIRPORTS.has(dest)) {
    return "uae_one_way";
  }
  if (ticket.isRoundTrip && (KSA_AIRPORTS.has(dest) || UAE_AIRPORTS.has(dest) || GULF_AIRPORTS.has(dest))) {
    return "gulf_other";
  }
  if (GULF_AIRPORTS.has(dest)) {
    return "gulf_other";
  }
  if (!ticket.isRoundTrip && ticket.category === "KSA") {
    return "ksa_one_way";
  }
  if (!ticket.isRoundTrip && ticket.category === "UAE") {
    return "uae_one_way";
  }
  if (
    ticket.category === "OMAN" ||
    ticket.category === "BAHRAIN" ||
    ticket.category === "KUWAIT" ||
    (ticket.isRoundTrip && (ticket.category === "KSA" || ticket.category === "UAE"))
  ) {
    return "gulf_other";
  }
  return "uk_other";
}

function buildBoundFlightGroupKey(raw: string): string {
  if (raw.length <= 160) return raw;
  const hash = createHash("sha256").update(raw).digest("hex").slice(0, 12);
  return `${raw.slice(0, 147)}:${hash}`;
}

function mapPackageToSyncV2(
  pkg: NormalizedUmrahPackage,
  ownTicketSeatsById?: ReadonlyMap<string, number>,
): AlRamlahVendorSyncPayloadV2["packages"][number] | null {
  const trueNetPkr = {
    sharing: positiveNetOrNull(pkg.roomRates.sharing.tfcNetPkr),
    quint: positiveNetOrNull(pkg.roomRates.quint.tfcNetPkr),
    quad: positiveNetOrNull(pkg.roomRates.quad.tfcNetPkr),
    triple: positiveNetOrNull(pkg.roomRates.triple.tfcNetPkr),
    double: positiveNetOrNull(pkg.roomRates.double.tfcNetPkr),
    childWithoutBed: positiveNetOrNull(pkg.childWithoutBedNetPkr),
    infant: positiveNetOrNull(pkg.infantNetPkr),
  };
  const hasAnyAdultRate =
    trueNetPkr.sharing !== null ||
    trueNetPkr.quint !== null ||
    trueNetPkr.quad !== null ||
    trueNetPkr.triple !== null ||
    trueNetPkr.double !== null;
  if (!hasAnyAdultRate) {
    return null;
  }

  const hasFlights = pkg.flights.length > 0;
  const packageMode: "with_flight" | "land_only" = hasFlights
    ? "with_flight"
    : "land_only";
  const outboundLeg = pkg.flights[0] ?? null;
  const returnLeg =
    pkg.flights.length >= 2 ? (pkg.flights[pkg.flights.length - 1] ?? null) : null;

  const rawGateway =
    hasFlights && pkg.gateway ? normalizeAirportCode(pkg.gateway) : "OWN";
  const gatewayCode = (rawGateway.length >= 2 ? rawGateway : "OWN").slice(0, 8);
  const ksaInboundLeg =
    pkg.flights.find((leg) => KSA_AIRPORTS.has(normalizeAirportCode(leg.sectorTo))) ??
    outboundLeg;
  const rawArrival = ksaInboundLeg?.sectorTo
    ? normalizeAirportCode(ksaInboundLeg.sectorTo)
    : pkg.landingAirport
      ? normalizeAirportCode(pkg.landingAirport)
      : "JED";
  const arrivalAirportCode = (rawArrival.length >= 2 ? rawArrival : "JED").slice(0, 8);
  const ksaReturnLeg =
    pkg.flights
      .slice(1)
      .find((leg) => KSA_AIRPORTS.has(normalizeAirportCode(leg.sectorFrom))) ??
    returnLeg;
  const rawReturnAirport =
    hasFlights && ksaReturnLeg?.sectorFrom
      ? normalizeAirportCode(ksaReturnLeg.sectorFrom)
      : "";
  const returnAirportCode =
    rawReturnAirport.length >= 2 ? rawReturnAirport.slice(0, 8) : null;

  const sectorSummary = buildFlightSectorSummary(pkg.flights).slice(0, 120);
  const departureDatePart = outboundLeg?.depDate || pkg.departureDate || "land";
  const outboundDepDate = (outboundLeg?.depDate || pkg.departureDate || "").trim();
  const returnDepDate = (
    ksaReturnLeg?.depDate ||
    returnLeg?.depDate ||
    pkg.returnDate ||
    ""
  ).trim();

  const makkahNights = Math.min(90, Math.max(0, Math.round(pkg.makkahNights)));
  const madinahNights = Math.min(90, Math.max(0, Math.round(pkg.madinahNights)));
  const inclusiveDaysDiff =
    outboundDepDate && returnDepDate
      ? diffIsoCalendarDays(outboundDepDate, returnDepDate)
      : null;
  const durationDays = Math.min(
    120,
    Math.max(
      1,
      inclusiveDaysDiff !== null && inclusiveDaysDiff >= 0
        ? inclusiveDaysDiff + 1
        : Math.round(pkg.days > 0 ? pkg.days : makkahNights + madinahNights),
    ),
  );

  const outboundFlightKeyPart =
    outboundLeg?.flightNo.trim().replace(/\s+/g, "").toUpperCase() || pkg.id;
  const returnFlightKeyPart =
    ksaReturnLeg?.flightNo.trim().replace(/\s+/g, "").toUpperCase() || "ONEWAY";
  const returnDatePart = returnDepDate || "none";
  const blockPart =
    pkg.selectedGroupTicketId?.trim() ||
    nullableTrimmed(pkg.packageSource)?.toLowerCase() ||
    pkg.id;
  const flightGroupKey = buildBoundFlightGroupKey(
    `tfc:flight:${gatewayCode}:${departureDatePart}:${returnDatePart}:${durationDays}d:${outboundFlightKeyPart}:${returnFlightKeyPart}:${blockPart}`,
  );

  const rawNamedAirline =
    pkg.airlineCanonical ||
    (pkg.airline ? normalizeAirlineName(pkg.airline) : "");
  const rawIata = resolveAirlineIataCode(
    rawNamedAirline && rawNamedAirline.toLowerCase() !== "unknown"
      ? rawNamedAirline
      : null,
    outboundLeg?.flightNo ?? returnLeg?.flightNo ?? null,
    null,
  );
  const airlineIataCode =
    rawIata && rawIata.length >= 2 && rawIata.length <= 3 ? rawIata : null;
  const resolvedFromIata = airlineIataCode
    ? normalizeAirlineName(airlineIataCode)
    : "";
  const airlineName = (
    (rawNamedAirline && rawNamedAirline.toLowerCase() !== "unknown"
      ? rawNamedAirline
      : "") ||
    resolvedFromIata ||
    (packageMode === "land_only" ? "Land Only" : "Unknown")
  ).slice(0, 120);

  const outboundIsDirect =
    outboundLeg !== null &&
    (KSA_AIRPORTS.has(normalizeAirportCode(outboundLeg.sectorTo)) ||
      pkg.flights.length === 1);

  const stays: AlRamlahVendorSyncStayLegV2[] = [];
  for (const h of pkg.hotels) {
    if (stays.length >= 10) break;
    const cityText = `${h.city} ${h.name}`;
    const city: "makkah" | "madinah" | null = /makk?ah|mecca/i.test(h.city)
      ? "makkah"
      : /madin|medin/i.test(h.city)
        ? "madinah"
        : /makk?ah|mecca/i.test(cityText) && !/madin|medin/i.test(cityText)
          ? "makkah"
          : /madin|medin/i.test(cityText)
            ? "madinah"
            : null;
    if (!city) continue;
    const mapped = mapHotelForSync(h, city === "makkah" ? "Makkah Hotel TBC" : "Madinah Hotel TBC");
    stays.push({
      leg: stays.length + 1,
      city,
      hotelName: mapped.name,
      stars: mapped.stars,
      distanceMeters: mapped.distanceMeters,
      isShuttle: mapped.isShuttle,
      nights: Math.min(90, Math.max(0, Math.round(h.nights))),
      ...(h.checkIn && isValidIsoCalendarDate(h.checkIn) ? { checkInDate: h.checkIn } : {}),
      ...(h.checkOut && isValidIsoCalendarDate(h.checkOut) ? { checkOutDate: h.checkOut } : {}),
    });
  }
  const citySequence = inferTfcCitySequence(stays, makkahNights, madinahNights);

  const outboundKsaIdx = pkg.flights.findIndex((leg) =>
    KSA_AIRPORTS.has(normalizeAirportCode(leg.sectorTo)),
  );
  const outboundPkgLegs =
    outboundKsaIdx >= 0 ? pkg.flights.slice(0, outboundKsaIdx + 1) : outboundLeg ? [outboundLeg] : [];
  const returnPkgLegs =
    outboundKsaIdx >= 0 && outboundKsaIdx + 1 < pkg.flights.length
      ? pkg.flights.slice(outboundKsaIdx + 1)
      : returnLeg && returnLeg !== outboundLeg
        ? [returnLeg]
        : [];
  const outboundSegments =
    outboundPkgLegs.length > 1
      ? buildTfcFlightSegments(
          outboundPkgLegs.map((l) => ({
            flightNo: l.flightNo,
            depDate: l.depDate,
            depTime: l.depTime,
            origin: l.sectorFrom,
            destination: l.sectorTo,
            arrDate: l.arrDate,
            arrTime: l.arrTime,
          })),
          airlineIataCode,
        )
      : undefined;
  const returnSegments =
    returnPkgLegs.length > 1
      ? buildTfcFlightSegments(
          returnPkgLegs.map((l) => ({
            flightNo: l.flightNo,
            depDate: l.depDate,
            depTime: l.depTime,
            origin: l.sectorFrom,
            destination: l.sectorTo,
            arrDate: l.arrDate,
            arrTime: l.arrTime,
          })),
          airlineIataCode,
        )
      : undefined;
  const outboundStops = Math.max(0, Math.min(3, outboundPkgLegs.length - 1));
  const outboundVia =
    outboundStops > 0 && outboundPkgLegs[0]
      ? normalizeAirportCode(outboundPkgLegs[0].sectorTo).toUpperCase()
      : null;

  const upstreamRefs: Record<string, string> = {
    packageId: pkg.id.trim(),
    ...(pkg.selectedGroupTicketId?.trim()
      ? { selectedGroupTicketId: pkg.selectedGroupTicketId.trim() }
      : {}),
  };

  const upstreamSource = nullableTrimmed(pkg.packageSource, 64);
  const upstreamSourceLower = upstreamSource?.toLowerCase() ?? "";
  const includesVisa = Boolean(pkg.visaIncluded) || upstreamSourceLower === "ecrm";
  const includesTransport = Boolean(
    pkg.transportRoute?.trim() ||
      pkg.visaWithTransport === true ||
      upstreamSourceLower === "ecrm" ||
      upstreamSourceLower === "upsky",
  );
  const includesZiyarat = /ziy?arat/i.test(
    `${pkg.packageName} ${pkg.transportRoute ?? ""}`,
  );

  const joinedTicketSeats =
    pkg.liveTicketSeats !== undefined && pkg.liveTicketSeats !== null
      ? pkg.liveTicketSeats
      : pkg.selectedGroupTicketId
        ? (ownTicketSeatsById?.get(pkg.selectedGroupTicketId) ?? null)
        : null;
  const effectiveSeats =
    pkg.availableRooms === 0
      ? 0
      : Math.min(
          2000,
          Math.max(
            0,
            Math.round(joinedTicketSeats !== null ? joinedTicketSeats : pkg.availableRooms),
          ),
        );

  const activeReturnLeg = ksaReturnLeg ?? returnLeg;
  const candidate = {
    vendorExternalRef: `tfc:${pkg.id.trim() || slugifyRef(pkg.packageName)}`.slice(0, 160),
    flightGroupKey,
    upstreamSource: nullableTrimmed(pkg.packageSource, 64),
    packageMode,
    isLandOnly: packageMode === "land_only",
    ...(citySequence ? { citySequence } : {}),
    title: `${durationDays} Days Umrah Package (${sectorSummary})`.slice(0, 240),
    durationDays,
    makkahNights,
    madinahNights,
    gatewayCode,
    arrivalAirportCode,
    returnAirportCode,
    sectorSummary,
    airlineName,
    airlineIataCode,
    outboundFlight:
      outboundLeg && isValidIsoCalendarDate(outboundDepDate)
        ? {
            flightNumber: (outboundLeg.flightNo.trim() || "TBC").slice(0, 32),
            departureDate: outboundDepDate,
            departureTime: nullableTrimmed(outboundLeg.depTime, 32),
            arrivalTime: nullableTrimmed(outboundLeg.arrTime, 32),
            baggage: nullableTrimmed(outboundLeg.baggage, 160),
            mealIncluded: parseMealBoolean(outboundLeg.meal),
            isDirect: outboundIsDirect,
            ...(outboundStops > 0 ? { stops: outboundStops } : {}),
            ...(outboundVia && /^[A-Z]{3}$/.test(outboundVia)
              ? { viaAirportCode: outboundVia }
              : {}),
            ...(outboundSegments ? { segments: outboundSegments } : {}),
          }
        : null,
    returnFlight:
      activeReturnLeg && isValidIsoCalendarDate(returnDepDate)
        ? {
            flightNumber: (activeReturnLeg.flightNo.trim() || "TBC").slice(0, 32),
            departureDate: returnDepDate,
            departureTime: nullableTrimmed(activeReturnLeg.depTime, 32),
            arrivalTime: nullableTrimmed(activeReturnLeg.arrTime, 32),
            baggage: nullableTrimmed(activeReturnLeg.baggage, 160),
            ...(returnSegments ? { segments: returnSegments } : {}),
          }
        : null,
    seatsAvailable: effectiveSeats,
    makkahHotel: pkg.makkahHotel
      ? mapHotelForSync(pkg.makkahHotel, "Makkah Hotel TBC")
      : {
          name: "Makkah Hotel TBC",
          stars: null,
          distanceMeters: null,
          isShuttle: false,
          road: null,
        },
    madinahHotel: pkg.madinahHotel
      ? mapHotelForSync(pkg.madinahHotel, "Madinah Hotel TBC")
      : null,
    ...(stays.length > 0 ? { stays } : {}),
    includesVisa,
    includesTransport,
    includesZiyarat,
    upstreamRefs,
    trueNetPkr,
  };

  const validated = alRamlahVendorSyncPackageV2Schema.safeParse(candidate);
  if (!validated.success) {
    logger.warn("Skipped malformed TFC v2 package row", {
      vendorExternalRef: candidate.vendorExternalRef,
      issues: validated.error.issues.slice(0, 3).map((i) => i.message),
    });
    return null;
  }
  return validated.data;
}

function lowestPackageNetPkr(
  pkg: AlRamlahVendorSyncPayloadV2["packages"][number],
): number {
  const candidates = [
    pkg.trueNetPkr.sharing,
    pkg.trueNetPkr.quint,
    pkg.trueNetPkr.quad,
    pkg.trueNetPkr.triple,
    pkg.trueNetPkr.double,
  ].filter((v): v is number => v !== null && v > 0);
  return candidates.length > 0 ? Math.min(...candidates) : Number.MAX_SAFE_INTEGER;
}

function groupPackagesByFlightMatrix(
  packages: AlRamlahVendorSyncPayloadV2["packages"],
): AlRamlahVendorSyncPayloadV2["packages"] {
  const grouped = new Map<string, AlRamlahVendorSyncPayloadV2["packages"]>();
  for (const pkg of packages) {
    const bucket = grouped.get(pkg.flightGroupKey);
    if (bucket) {
      bucket.push(pkg);
    } else {
      grouped.set(pkg.flightGroupKey, [pkg]);
    }
  }

  const out: AlRamlahVendorSyncPayloadV2["packages"] = [];
  for (const [flightGroupKey, group] of grouped) {
    const sorted = [...group].sort(
      (a, b) => lowestPackageNetPkr(a) - lowestPackageNetPkr(b),
    );
    const lead = sorted[0];
    if (!lead) continue;

    const hotelOptions: AlRamlahVendorSyncHotelOptionV2[] = sorted.map((opt) => ({
      optionRef: opt.vendorExternalRef,
      title: (opt.madinahHotel
        ? `${opt.makkahHotel.name} + ${opt.madinahHotel.name}`
        : opt.makkahHotel.name
      ).slice(0, 240),
      makkahNights: opt.makkahNights,
      madinahNights: opt.madinahNights,
      makkahHotel: opt.makkahHotel,
      madinahHotel: opt.madinahHotel,
      ...(opt.stays && opt.stays.length > 0 ? { stays: opt.stays } : {}),
      ...(opt.upstreamRefs ? { upstreamRefs: opt.upstreamRefs } : {}),
      trueNetPkr: opt.trueNetPkr,
    }));

    const mergedGifted = [
      ...new Set(group.flatMap((g) => g.giftedInclusions ?? [])),
    ];

    out.push({
      ...lead,
      vendorExternalRef: flightGroupKey,
      outboundFlight:
        lead.outboundFlight ??
        group.find((g) => g.outboundFlight !== null)?.outboundFlight ??
        null,
      returnFlight:
        lead.returnFlight ??
        group.find((g) => g.returnFlight !== null)?.returnFlight ??
        null,
      seatsAvailable: Math.max(...group.map((g) => g.seatsAvailable)),
      includesVisa: group.some((g) => g.includesVisa),
      includesTransport: group.some((g) => g.includesTransport),
      includesZiyarat: group.some((g) => g.includesZiyarat),
      ...(mergedGifted.length > 0 ? { giftedInclusions: mergedGifted } : {}),
      hotelOptions,
    });
  }
  return out;
}

export interface RawCalculatorHotelInput {
  _id?: string;
  id?: string;
  hotelName?: string;
  name?: string;
  city?: string;
  distance?: number | string | null;
  rating?: number | null;
  mapUrl?: string | null;
  location?: { mapUrl?: string | null } | null;
  isActive?: boolean;
  roomOptions?: Array<{
    name?: string;
    sellingPricePerNight?: number;
    capacity?: number;
  }>;
  rateSlabs?: Array<{
    fromDate?: string;
    toDate?: string;
    roomOptions?: Array<{
      name?: string;
      sellingPricePerNight?: number;
      capacity?: number;
    }>;
  }>;
}

export interface RawCalculatorVisaInput {
  _id?: string;
  visaName?: string;
  adultVisaSelling?: number;
  childVisaSelling?: number;
  infantVisaSelling?: number;
}

export interface RawCalculatorTransportInput {
  _id?: string;
  selectTransport?: string;
  route?: string;
  sellingRate?: number;
  status?: string;
}

export interface RawCalculatorCatalogInput {
  hotels?: RawCalculatorHotelInput[];
  umrahVisas?: RawCalculatorVisaInput[];
  transports?: RawCalculatorTransportInput[];
}

function positiveSanityHotelNetOrNull(value: number | null | undefined): number | null {
  const net = positiveNetOrNull(value);
  return net !== null && net >= MIN_HOTEL_NIGHTLY_PKR ? net : null;
}

function pickSharingNightlyNet(
  options: Array<{ name?: string; sellingPricePerNight?: number; capacity?: number }>,
): number | null {
  for (const opt of options) {
    if (!isPerPersonRoomOption(opt)) continue;
    const net = positiveSanityHotelNetOrNull(opt.sellingPricePerNight);
    if (net !== null) return net;
  }
  return null;
}

function pickPrivateNightlyNet(
  options: Array<{ name?: string; sellingPricePerNight?: number; capacity?: number }>,
): number | null {
  const nonSharing = options.filter((opt) => !isPerPersonRoomOption(opt));
  const preferred = nonSharing.find(
    (opt) =>
      /standard|sepr?ate|full\s*room/i.test(opt.name ?? "") &&
      positiveSanityHotelNetOrNull(opt.sellingPricePerNight) !== null,
  );
  if (preferred) {
    return positiveSanityHotelNetOrNull(
      normalizeWholeRoomNightlyPkr(nonSharing, preferred),
    );
  }

  const multiCapacity = nonSharing.find(
    (opt) =>
      (opt.capacity ?? 0) > 1 &&
      positiveSanityHotelNetOrNull(opt.sellingPricePerNight) !== null,
  );
  if (multiCapacity) {
    return positiveSanityHotelNetOrNull(
      normalizeWholeRoomNightlyPkr(nonSharing, multiCapacity),
    );
  }

  for (const opt of nonSharing) {
    const net = positiveSanityHotelNetOrNull(
      normalizeWholeRoomNightlyPkr(nonSharing, opt),
    );
    if (net !== null) return net;
  }
  return null;
}

function mapCalculatorCatalogToSyncV2(
  raw: RawCalculatorCatalogInput,
  exportedAtIso?: string,
): AlRamlahVendorSyncCalculatorCatalogV2 {
  const out: AlRamlahVendorSyncCalculatorCatalogV2 = {};
  const todayIso = getPktTodayIso(
    exportedAtIso ? new Date(exportedAtIso) : new Date(),
  );

  if (raw.hotels !== undefined) {
    const hotels: NonNullable<AlRamlahVendorSyncCalculatorCatalogV2["hotels"]> = [];
    for (const h of raw.hotels) {
      if (h.isActive === false) continue;
      const rawCity = (h.city ?? "").trim();
      const city: "makkah" | "madinah" | null = /makk?ah|mecca/i.test(rawCity)
        ? "makkah"
        : /madin|medin/i.test(rawCity)
          ? "madinah"
          : null;
      if (!city) continue;

      const rawName = (h.hotelName || h.name || "").trim();
      const road = extractHotelRoad(rawName);
      const distanceMeters = clampDistanceMeters(
        parseDistanceMeters(h.distance) ?? parseDistanceMeters(rawName),
      );
      const isShuttle = isShuttleHotel(rawName, distanceMeters);
      const googleMapsUrl = normalizeGoogleMapsUrl(h.mapUrl ?? h.location?.mapUrl);
      const cleanName = (
        cleanTfcHotelName(rawName) ||
        stripSupplierBrandingToEmpty(rawName) ||
        rawName
      ).slice(0, 160);
      if (!cleanName) continue;

      const rawId = (h._id || h.id || "").trim();
      const vendorHotelRef = (
        rawId ? `tfc-hotel:${rawId}` : `tfc-hotel:${city}:${slugifyRef(cleanName)}`
      ).slice(0, 160);
      // Treat anomalous <3★ ratings in TFC /api/hotels/all as unverified null (E-120).
      const stars =
        h.rating !== null &&
        h.rating !== undefined &&
        Number.isFinite(h.rating) &&
        h.rating >= 3 &&
        h.rating <= 7
          ? h.rating
          : null;

      const primaryOpts = h.roomOptions ?? [];
      const slabs = h.rateSlabs ?? [];
      const matchedSlab =
        slabs.find(
          (s) =>
            Boolean(s.fromDate && s.toDate) &&
            todayIso >= (s.fromDate ?? "") &&
            todayIso <= (s.toDate ?? "") &&
            (s.roomOptions?.length ?? 0) > 0,
        ) ?? null;
      const slabOpts = matchedSlab?.roomOptions ?? [];

      // E-108: Check active date-matched slab BEFORE base roomOptions; never fall back to expired/corrupt allSlabOpts.
      const sharingNetNightlyPkr =
        pickSharingNightlyNet(slabOpts) ?? pickSharingNightlyNet(primaryOpts);
      const privateRoomNetNightlyPkr =
        pickPrivateNightlyNet(slabOpts) ?? pickPrivateNightlyNet(primaryOpts);

      const hotelCandidate = {
        vendorHotelRef,
        name: cleanName,
        city,
        stars,
        distanceMeters,
        isShuttle,
        road: road ? road.slice(0, 160) : null,
        ...(googleMapsUrl ? { googleMapsUrl } : {}),
        sharingNetNightlyPkr,
        privateRoomNetNightlyPkr,
      };
      const parsed = AlRamlahVendorSyncCatalogHotelV2Schema.safeParse(hotelCandidate);
      if (parsed.success) {
        hotels.push(parsed.data);
      } else {
        logger.warn("Skipped malformed TFC v2 catalog hotel", {
          vendorHotelRef,
          issues: parsed.error.issues.slice(0, 3).map((i) => i.message),
        });
      }
    }
    out.hotels = hotels;
  }

  if (raw.umrahVisas !== undefined) {
    const visas: NonNullable<AlRamlahVendorSyncCalculatorCatalogV2["visas"]> = [];
    for (const v of raw.umrahVisas) {
      const adultNetPkr = positiveNetOrNull(v.adultVisaSelling);
      if (adultNetPkr === null) continue;
      const rawTitle = (v.visaName ?? "").trim();
      const title = (
        stripSupplierBrandingToEmpty(rawTitle) ||
        rawTitle ||
        "Umrah Visa"
      ).slice(0, 200);
      const rawId = v._id?.trim() ?? "";
      const vendorVisaRef = (
        rawId ? `tfc-visa:${rawId}` : `tfc-visa:${slugifyRef(title)}`
      ).slice(0, 160);
      const includesTransport = !/without/i.test(rawTitle) && /with/i.test(rawTitle);
      const visaCandidate = {
        vendorVisaRef,
        title,
        includesTransport,
        adultNetPkr,
        childNetPkr: positiveNetOrNull(v.childVisaSelling),
        infantNetPkr: positiveNetOrNull(v.infantVisaSelling),
      };
      const parsed = AlRamlahVendorSyncCatalogVisaV2Schema.safeParse(visaCandidate);
      if (parsed.success) {
        visas.push(parsed.data);
      } else {
        logger.warn("Skipped malformed TFC v2 catalog visa", {
          vendorVisaRef,
          issues: parsed.error.issues.slice(0, 3).map((i) => i.message),
        });
      }
    }
    out.visas = visas;
  }

  if (raw.transports !== undefined) {
    const transports: NonNullable<AlRamlahVendorSyncCalculatorCatalogV2["transports"]> = [];
    for (const t of raw.transports) {
      if (t.status && t.status.trim().toLowerCase() !== "active") continue;
      const netPkr = positiveNetOrNull(t.sellingRate);
      const vehicle = (t.selectTransport ?? "").trim().slice(0, 160);
      const route = (t.route ?? "").trim().slice(0, 240);
      if (netPkr === null || !vehicle || !route) continue;
      const rawId = t._id?.trim() ?? "";
      const vendorTransportRef = (
        rawId ? `tfc-tr:${rawId}` : `tfc-tr:${slugifyRef(vehicle)}:${slugifyRef(route)}`
      ).slice(0, 160);
      const trCandidate = {
        vendorTransportRef,
        vehicle,
        route,
        netPkr,
      };
      const parsed = AlRamlahVendorSyncCatalogTransportV2Schema.safeParse(trCandidate);
      if (parsed.success) {
        transports.push(parsed.data);
      } else {
        logger.warn("Skipped malformed TFC v2 catalog transport", {
          vendorTransportRef,
          issues: parsed.error.issues.slice(0, 3).map((i) => i.message),
        });
      }
    }
    out.transports = transports;
  }

  return out;
}

function mapTicketToSyncV2(
  ticket: NormalizedGroupTicket,
): AlRamlahVendorSyncPayloadV2["tickets"][number] | null {
  const adultNet = positiveNetOrNull(ticket.adultNetPkr);
  const outboundDate = (ticket.departureDate || ticket.legs[0]?.depDate || "").trim();
  if (adultNet === null || !isValidIsoCalendarDate(outboundDate)) {
    return null;
  }

  const rawOrigin = ticket.origin ? normalizeAirportCode(ticket.origin) : "";
  const rawDest = ticket.destination ? normalizeAirportCode(ticket.destination) : "";
  if (!/^[A-Z]{2,8}$/i.test(rawOrigin) || !/^[A-Z]{2,8}$/i.test(rawDest)) {
    logger.warn("Dropped TFC v2 ticket with missing or corrupt airport code", {
      ticketId: ticket.id,
      sector: ticket.sector,
      origin: ticket.origin,
      destination: ticket.destination,
    });
    return null;
  }
  const originCode = rawOrigin.toUpperCase().slice(0, 8);
  const destinationCode = rawDest.toUpperCase().slice(0, 8);
  if (originCode === destinationCode) {
    logger.warn("Dropped TFC v2 ticket with corrupt self-loop sector (origin === destination)", {
      ticketId: ticket.id,
      sector: ticket.sector,
      originCode,
      destinationCode,
    });
    return null;
  }
  const outboundLeg = ticket.legs[0] ?? null;
  const returnLeg =
    ticket.isRoundTrip && ticket.legs.length >= 2
      ? (ticket.legs[ticket.legs.length - 1] ?? null)
      : null;

  const returnDate = ticket.isRoundTrip
    ? nullableTrimmed(ticket.returnDate ?? returnLeg?.depDate)
    : null;

  if (
    ticket.isRoundTrip &&
    (!returnDate || !isValidIsoCalendarDate(returnDate) || returnDate < outboundDate)
  ) {
    logger.warn("Dropped TFC v2 round-trip ticket with invalid or missing returnDate", {
      ticketId: ticket.id,
      outboundDate,
      returnDate,
    });
    return null;
  }

  const rawNamedAirline =
    ticket.airlineCanonical ||
    (ticket.airline ? normalizeAirlineName(ticket.airline) : "");
  const rawIata = resolveAirlineIataCode(
    rawNamedAirline && rawNamedAirline.toLowerCase() !== "unknown"
      ? rawNamedAirline
      : null,
    outboundLeg?.flightNo ?? returnLeg?.flightNo ?? null,
    ticket.airlineShortName,
  );
  const airlineIataCode =
    rawIata && rawIata.length >= 2 && rawIata.length <= 3 ? rawIata : null;
  const resolvedFromIata = airlineIataCode
    ? normalizeAirlineName(airlineIataCode)
    : "";
  const airlineName = (
    (rawNamedAirline && rawNamedAirline.toLowerCase() !== "unknown"
      ? rawNamedAirline
      : "") ||
    resolvedFromIata ||
    "Unknown"
  ).slice(0, 120);

  const sectorRaw = ticket.sector.trim() || `${originCode}-${destinationCode}`;
  const sector = (sectorRaw.length >= 3 ? sectorRaw : `${originCode}-${destinationCode}`).slice(
    0,
    64,
  );

  let outboundLegs = ticket.legs;
  let returnLegs: NormalizedGroupTicket["legs"] = [];
  if (ticket.isRoundTrip && ticket.legs.length >= 2) {
    const turnaroundIdx = ticket.legs.findIndex(
      (l) => l.destination.toUpperCase() === destinationCode,
    );
    const splitAt =
      turnaroundIdx >= 0 && turnaroundIdx + 1 < ticket.legs.length
        ? turnaroundIdx + 1
        : Math.ceil(ticket.legs.length / 2);
    outboundLegs = ticket.legs.slice(0, splitAt);
    returnLegs = ticket.legs.slice(splitAt);
  }
  const stops = Math.max(0, Math.min(3, outboundLegs.length - 1));
  const isDirect = stops === 0;
  const rawVia =
    stops > 0 && outboundLegs[0]?.destination
      ? normalizeAirportCode(outboundLegs[0].destination).toUpperCase()
      : null;
  const viaAirportCode = rawVia && /^[A-Z]{3}$/.test(rawVia) ? rawVia : null;
  const outboundSegments = buildTfcFlightSegments(outboundLegs, airlineIataCode);
  const returnSegments = ticket.isRoundTrip
    ? buildTfcFlightSegments(returnLegs, airlineIataCode)
    : undefined;
  const infantNet = positiveNetOrNull(ticket.infantNetPkr);
  const childNet = positiveNetOrNull(ticket.childNetPkr);

  const candidate = {
    vendorExternalRef: `tfc-tix:${ticket.id}`.slice(0, 160),
    upstreamSource: nullableTrimmed(ticket.source, 64),
    category: mapTicketSyncCategory({
      isRoundTrip: ticket.isRoundTrip,
      destinationCode,
      category: ticket.category,
    }),
    isRoundTrip: ticket.isRoundTrip,
    originCode,
    destinationCode,
    sector,
    airlineName,
    airlineIataCode,
    outboundFlightNumber: (outboundLeg?.flightNo.trim() || "TBC").slice(0, 32),
    outboundDate,
    outboundTime: nullableTrimmed(outboundLeg?.depTime, 16),
    ...(outboundSegments?.[outboundSegments.length - 1]?.arrivesNextDay !== undefined
      ? { outboundArrivesNextDay: outboundSegments[outboundSegments.length - 1]!.arrivesNextDay }
      : {}),
    returnFlightNumber: ticket.isRoundTrip
      ? nullableTrimmed(returnLeg?.flightNo, 32)
      : null,
    returnDate,
    returnTime: ticket.isRoundTrip ? nullableTrimmed(returnLeg?.depTime, 16) : null,
    ...(returnSegments?.[returnSegments.length - 1]?.arrivesNextDay !== undefined
      ? { returnArrivesNextDay: returnSegments[returnSegments.length - 1]!.arrivesNextDay }
      : {}),
    isDirect,
    stops,
    viaAirportCode,
    ...(outboundSegments ? { outboundSegments } : {}),
    ...(returnSegments ? { returnSegments } : {}),
    baggage: nullableTrimmed(ticket.baggage, 160),
    outboundBaggageKg: ticket.outboundBaggageKg,
    returnBaggageKg: ticket.returnBaggageKg,
    mealIncluded: ticket.mealIncluded,
    seatsAvailable: Math.min(2000, Math.max(0, Math.round(ticket.seatsAvailable))),
    allowsChildren: true,
    allowsInfants: true,
    infantPolicy: infantNet !== null ? ("priced" as const) : ("on_call" as const),
    upstreamRefs: {
      ticketId: ticket.id,
      source: ticket.source,
    },
    trueNetPkr: {
      adult: adultNet,
      child: childNet,
      infant: infantNet,
    },
  };

  const validated = alRamlahVendorSyncTicketV2Schema.safeParse(candidate);
  if (!validated.success) {
    logger.warn("Skipped malformed TFC v2 ticket row", {
      vendorExternalRef: candidate.vendorExternalRef,
      issues: validated.error.issues.slice(0, 3).map((i) => i.message),
    });
    return null;
  }
  return validated.data;
}

export function buildAlRamlahVendorSyncV2(input: {
  packages?: NormalizedUmrahPackage[];
  tickets?: NormalizedGroupTicket[];
  portalMeta?: AlRamlahVendorSyncPayloadV2["portalMeta"];
  authHealth?: AlRamlahVendorSyncAuthHealthV2_1;
  pricingModel?: AlRamlahVendorSyncPricingModelV2_1;
  fulfillmentPolicy?: AlRamlahVendorSyncFulfillmentPolicyV2_1;
  discountCanary?: AlRamlahVendorSyncDiscountCanaryV2_1;
  reconciliation?: AlRamlahVendorSyncPayloadV2["reconciliation"];
  churnedExternalIds?: string[];
  failedIds?: string[];
  quarantineWarnings?: string[];
  quarantinedItems?: AlRamlahVendorSyncPayloadV2["quarantinedItems"];
  exportedAtIso?: string;
  groupByFlightMatrix?: boolean;
  ownTicketSeatsById?: ReadonlyMap<string, number>;
  calculatorCatalog?: RawCalculatorCatalogInput;
}): AlRamlahVendorSyncPayloadV2 {
  const exportedAtIso = input.exportedAtIso ?? new Date().toISOString();
  const mappedPackages = (input.packages ?? [])
    .map((pkg) => mapPackageToSyncV2(pkg, input.ownTicketSeatsById))
    .filter(
      (p): p is AlRamlahVendorSyncPayloadV2["packages"][number] => p !== null,
    );
  const packages =
    input.groupByFlightMatrix === true
      ? groupPackagesByFlightMatrix(mappedPackages)
      : mappedPackages;
  const tickets = (input.tickets ?? [])
    .map(mapTicketToSyncV2)
    .filter(
      (t): t is AlRamlahVendorSyncPayloadV2["tickets"][number] => t !== null,
    );
  const calculatorCatalog = input.calculatorCatalog
    ? mapCalculatorCatalogToSyncV2(input.calculatorCatalog, exportedAtIso)
    : undefined;

  const priceBasis = input.portalMeta?.priceBasis ?? "b2b_net";
  const commissionAppliedPkr =
    input.portalMeta?.commissionAppliedPkr ??
    input.portalMeta?.upskyCommissionAppliedPkr ??
    0;
  const portalMeta: AlRamlahVendorSyncPortalMetaV2 = {
    ...(input.portalMeta ?? {}),
    priceBasis,
  };
  const pricingModel: AlRamlahVendorSyncPricingModelV2_1 = input.pricingModel ?? {
    priceBasis,
    supportsCommissionDeduction: false,
    commissionAppliedPkr,
    portalMarkupDetectedPkr: input.portalMeta?.portalMarkupDetectedPkr ?? null,
    portalMarkupStrippedPkr: input.portalMeta?.portalMarkupStrippedPkr ?? null,
    preDeductedDiscountPkr: null,
  };
  const fulfillmentPolicy: AlRamlahVendorSyncFulfillmentPolicyV2_1 =
    input.fulfillmentPolicy ?? {
      supplierTier: "reseller",
      seatFulfillmentMode: "held_allotment",
      holdTtlMinutes: null,
      bankSettlementReady: true,
      warnings: [],
    };

  const payload: AlRamlahVendorSyncPayloadV2 = {
    schemaVersion: ALRAMLAH_VENDOR_SYNC_SCHEMA_VERSION,
    vendor: "tfctours",
    exportedAtIso,
    ...(input.authHealth ? { authHealth: input.authHealth } : {}),
    pricingModel,
    fulfillmentPolicy,
    ...(input.discountCanary ? { discountCanary: input.discountCanary } : {}),
    portalMeta,
    packages,
    tickets,
    ...(calculatorCatalog ? { calculatorCatalog } : {}),
    ...(input.reconciliation ? { reconciliation: input.reconciliation } : {}),
    ...(input.churnedExternalIds ? { churnedExternalIds: input.churnedExternalIds } : {}),
    ...(input.failedIds ? { failedIds: input.failedIds } : {}),
    ...(input.quarantineWarnings ? { quarantineWarnings: input.quarantineWarnings } : {}),
    ...(input.quarantinedItems ? { quarantinedItems: input.quarantinedItems } : {}),
  };

  return alRamlahVendorSyncPayloadV2_1Schema.parse(payload);
}

export const buildAlRamlahVendorSyncV2_1 = buildAlRamlahVendorSyncV2;

/**
 * Validates that outbound vendor-sync pushes ONLY target Al Ramlah Travels
 * (`http://localhost:*`, `http://127.0.0.1:*`, `http://[::1]:*`, or `https://alramlahtravels.com/*`)
 * and NEVER `tfctours.com` (CONST-SEC-01).
 */
export function validateAlRamlahSyncUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ALRAMLAH_SYNC_URL: "${rawUrl}".`);
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "tfctours.com" || host.endsWith(".tfctours.com")) {
    throw new Error(
      `Blocked by CONST-SEC-01: pushAlRamlahVendorSync cannot target "${parsed.hostname}".`,
    );
  }

  const isLocalHost =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1";
  const isAlRamlahHttps =
    parsed.protocol === "https:" &&
    (host === "alramlahtravels.com" || host.endsWith(".alramlahtravels.com"));
  const isLocalHttp =
    (parsed.protocol === "http:" || parsed.protocol === "https:") && isLocalHost;

  if (!isLocalHttp && !isAlRamlahHttps) {
    throw new Error(
      `Blocked by Al Ramlah sync URL allowlist: "${rawUrl}" must target localhost, 127.0.0.1, [::1], or https://alramlahtravels.com.`,
    );
  }

  return parsed;
}

export interface PushAlRamlahSyncConfigOverride {
  syncUrl?: string;
  token?: string;
  credentialsFile?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface PushAlRamlahSyncResult {
  ok: boolean;
  status: number;
  syncUrl: string;
  schemaVersion: "al-ramlah-vendor-sync/v2.1";
  vendor: "tfctours";
  packagesSent: number;
  ticketsSent: number;
  exportedAtIso: string;
  response: unknown;
}

export async function pushAlRamlahVendorSync(
  payload: AlRamlahVendorSyncPayloadV2,
  configOverride?: PushAlRamlahSyncConfigOverride,
): Promise<PushAlRamlahSyncResult> {
  const validatedPayload = alRamlahVendorSyncPayloadV2Schema.parse(payload);
  const envConfig = loadAlRamlahSyncConfig(configOverride?.credentialsFile);
  const rawSyncUrl = configOverride?.syncUrl?.trim() || envConfig.syncUrl;
  const token = configOverride?.token?.trim() || envConfig.token;

  const targetUrl = validateAlRamlahSyncUrl(rawSyncUrl);

  if (!token) {
    throw new Error(
      "Missing ALRAMLAH_SYNC_TOKEN in process.env or ~/.tfctours-mcp/.env.",
    );
  }

  const fetchFn = configOverride?.fetchImpl ?? fetch;
  const timeoutMs = configOverride?.timeoutMs ?? 30_000;

  const res = await fetchFn(targetUrl.toString(), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(validatedPayload),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await res.text();
  let responseBody: unknown = null;
  if (text.trim()) {
    try {
      responseBody = JSON.parse(text) as unknown;
    } catch {
      responseBody = { rawText: text };
    }
  }

  if (!res.ok) {
    logger.warn("Al Ramlah vendor-sync push returned non-OK status", {
      syncUrl: targetUrl.origin + targetUrl.pathname,
      status: res.status,
    });
  } else {
    logger.info("Al Ramlah vendor-sync v2 push succeeded", {
      syncUrl: targetUrl.origin + targetUrl.pathname,
      packagesSent: validatedPayload.packages.length,
      ticketsSent: validatedPayload.tickets.length,
    });
  }

  return {
    ok: res.ok,
    status: res.status,
    syncUrl: targetUrl.toString(),
    schemaVersion: validatedPayload.schemaVersion,
    vendor: "tfctours",
    packagesSent: validatedPayload.packages.length,
    ticketsSent: validatedPayload.tickets.length,
    exportedAtIso: validatedPayload.exportedAtIso,
    response: responseBody,
  };
}
