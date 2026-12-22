import { z } from "zod";
import { TFC_BASE_URL } from "../chrome.js";
import {
  applyAlRamlahMarkup,
  type MarkupOptions,
} from "../domain/pricing.js";
import { logger } from "../logger.js";
import { formatPktTimestamp, isValidIsoCalendarDate } from "../platform.js";
import { tfcApiGetJson } from "./api.js";
import { searchUmrahPackages } from "./packages.js";
import { searchGroupTickets } from "./tickets.js";

const CACHE_TTL_MS = 180_000;

const hotelRoomOptionSchema = z.object({
  name: z.string().nullable().optional().transform((v) => v || "Standard Room"),
  sellingPricePerNight: z.number().nullable().optional().transform((v) => v ?? 0),
  capacity: z.number().nullable().optional().transform((v) => v ?? 4),
});

const hotelRateSlabSchema = z.object({
  fromDate: z.string().nullable().optional().transform((v) => v ?? ""),
  toDate: z.string().nullable().optional().transform((v) => v ?? ""),
  roomOptions: z.array(hotelRoomOptionSchema).nullable().optional().transform((v) => v ?? []),
});

const hotelRecordSchema = z.object({
  _id: z.string().nullable().optional().transform((v) => v ?? undefined),
  id: z.string().nullable().optional().transform((v) => v ?? undefined),
  hotelName: z.string().nullable().optional().transform((v) => v ?? ""),
  name: z.string().nullable().optional().transform((v) => v ?? ""),
  city: z.string().nullable().optional().transform((v) => v ?? ""),
  country: z.string().nullable().optional().transform((v) => v ?? ""),
  distance: z.union([z.number(), z.string()]).nullable().optional(),
  rating: z.number().nullable().optional(),
  mapUrl: z.string().nullable().optional(),
  location: z
    .object({
      mapUrl: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  isActive: z.boolean().nullable().optional().transform((v) => v ?? true),
  roomOptions: z.array(hotelRoomOptionSchema).nullable().optional().transform((v) => v ?? []),
  rateSlabs: z.array(hotelRateSlabSchema).nullable().optional().transform((v) => v ?? []),
});

const umrahVisaSchema = z.object({
  _id: z.string().nullable().optional().transform((v) => v ?? undefined),
  visaName: z.string().nullable().optional().transform((v) => v ?? ""),
  adultVisaSelling: z.number().nullable().optional().transform((v) => v ?? 0),
  childVisaSelling: z.number().nullable().optional().transform((v) => v ?? 0),
  infantVisaSelling: z.number().nullable().optional().transform((v) => v ?? 0),
});

const transportRateSchema = z.object({
  _id: z.string().nullable().optional().transform((v) => v ?? undefined),
  selectTransport: z.string().nullable().optional().transform((v) => v ?? ""),
  route: z.string().nullable().optional().transform((v) => v ?? ""),
  sellingRate: z.number().nullable().optional().transform((v) => v ?? 0),
  status: z.string().nullable().optional().transform((v) => v || "active"),
});

const tourVisaSchema = z.object({
  _id: z.string().nullable().optional().transform((v) => v ?? undefined),
  visaTitle: z.string().nullable().optional().transform((v) => v ?? ""),
  country: z.string().nullable().optional().transform((v) => v ?? ""),
  adultSellingPrice: z.number().nullable().optional().transform((v) => v ?? 0),
  childSellingPrice: z.number().nullable().optional().transform((v) => v ?? 0),
  infantSellingPrice: z.number().nullable().optional().transform((v) => v ?? 0),
});

export type HotelRecord = z.infer<typeof hotelRecordSchema>;
export type HotelRateSlab = z.infer<typeof hotelRateSlabSchema>;
export type HotelRoomOption = z.infer<typeof hotelRoomOptionSchema>;
export type UmrahVisaRecord = z.infer<typeof umrahVisaSchema>;
export type TransportRateRecord = z.infer<typeof transportRateSchema>;
export type TourVisaRecord = z.infer<typeof tourVisaSchema>;

export interface CalculatorQuarantineCounts {
  hotels: number;
  umrahVisas: number;
  transports: number;
  tourVisas: number;
}

let calcCache: {
  fetchedAt: number;
  fetchedAtPkt: string;
  hotels: HotelRecord[];
  umrahVisas: UmrahVisaRecord[];
  transports: TransportRateRecord[];
  tourVisas: TourVisaRecord[];
  hasTourVisas: boolean;
  quarantinedCounts: CalculatorQuarantineCounts;
} | null = null;

export function clearCalculatorCatalogCache(): void {
  calcCache = null;
}

function parseRowsQuarantined<T>(
  rows: unknown,
  schema: z.ZodType<T>,
  label: string,
): { items: T[]; skippedCount: number } {
  if (!Array.isArray(rows)) {
    return { items: [], skippedCount: 0 };
  }
  const items: T[] = [];
  let skippedCount = 0;
  for (let idx = 0; idx < rows.length; idx++) {
    const parsed = schema.safeParse(rows[idx]);
    if (parsed.success) {
      items.push(parsed.data);
    } else {
      skippedCount += 1;
      logger.warn(`Skipped malformed TFC calculator ${label} row`, {
        index: idx,
        issues: parsed.error.issues.slice(0, 3).map((i) => i.message),
      });
    }
  }
  return { items, skippedCount };
}

export async function fetchCalculatorCatalogs(
  refresh = false,
  options?: { includeTourVisas?: boolean },
) {
  const includeTourVisas = options?.includeTourVisas ?? true;
  const now = Date.now();
  if (!refresh && calcCache && now - calcCache.fetchedAt < CACHE_TTL_MS) {
    if (!includeTourVisas || calcCache.hasTourVisas) {
      return {
        ...calcCache,
        cacheHit: true,
        cacheAgeSeconds: Math.round((now - calcCache.fetchedAt) / 1000),
      };
    }
    const tourVisasRaw = await tfcApiGetJson<{ data?: unknown[] }>(
      "/api/tour-visa-rates",
    );
    const parsedTourVisas = parseRowsQuarantined(
      tourVisasRaw?.data,
      tourVisaSchema,
      "tourVisa",
    );
    calcCache = {
      ...calcCache,
      tourVisas: parsedTourVisas.items,
      hasTourVisas: true,
      quarantinedCounts: {
        ...calcCache.quarantinedCounts,
        tourVisas: parsedTourVisas.skippedCount,
      },
    };
    return {
      ...calcCache,
      cacheHit: false,
      cacheAgeSeconds: Math.round((now - calcCache.fetchedAt) / 1000),
    };
  }

  const hotelsRaw = await tfcApiGetJson<{ data?: unknown[] }>("/api/hotels/all");
  const visasRaw = await tfcApiGetJson<unknown>("/api/ummrah-visa");
  const transportRaw = await tfcApiGetJson<{ data?: unknown[] }>(
    "/api/transport-route-rates",
  );
  const tourVisasRaw = includeTourVisas
    ? await tfcApiGetJson<{ data?: unknown[] }>("/api/tour-visa-rates")
    : null;

  const visaArray = Array.isArray(visasRaw)
    ? visasRaw
    : visasRaw &&
        typeof visasRaw === "object" &&
        Array.isArray((visasRaw as { data?: unknown[] }).data)
      ? (visasRaw as { data: unknown[] }).data
      : [];

  const parsedHotels = parseRowsQuarantined(
    hotelsRaw?.data,
    hotelRecordSchema,
    "hotel",
  );
  const parsedUmrahVisas = parseRowsQuarantined(
    visaArray,
    umrahVisaSchema,
    "umrahVisa",
  );
  const parsedTransports = parseRowsQuarantined(
    transportRaw?.data,
    transportRateSchema,
    "transport",
  );
  const parsedTourVisas = includeTourVisas
    ? parseRowsQuarantined(tourVisasRaw?.data, tourVisaSchema, "tourVisa")
    : { items: [] as TourVisaRecord[], skippedCount: 0 };
  const fetchedAtPkt = formatPktTimestamp();

  calcCache = {
    fetchedAt: Date.now(),
    fetchedAtPkt,
    hotels: parsedHotels.items,
    umrahVisas: parsedUmrahVisas.items,
    transports: parsedTransports.items,
    tourVisas: parsedTourVisas.items,
    hasTourVisas: includeTourVisas,
    quarantinedCounts: {
      hotels: parsedHotels.skippedCount,
      umrahVisas: parsedUmrahVisas.skippedCount,
      transports: parsedTransports.skippedCount,
      tourVisas: parsedTourVisas.skippedCount,
    },
  };

  return {
    ...calcCache,
    cacheHit: false,
    cacheAgeSeconds: 0,
  };
}

export function isPerPersonRoomOption(opt: {
  name?: string;
  capacity?: number;
}): boolean {
  const name = opt.name ?? "";
  if (/shar/i.test(name)) return true;
  if (
    opt.capacity === 1 &&
    !/full|single|private|standard|sepr?ate|double|triple|quad|quard|quint/i.test(
      name,
    )
  ) {
    return true;
  }
  return false;
}

export function isTieredPerPersonSuitePool(
  options: ReadonlyArray<{
    name?: string;
    sellingPricePerNight?: number;
    capacity?: number;
  }>,
): boolean {
  const nonSharing = options.filter(
    (opt) =>
      !isPerPersonRoomOption(opt) &&
      (opt.capacity ?? 0) >= 2 &&
      (opt.sellingPricePerNight ?? 0) > 0 &&
      !/standard|sepr?ate|full\s*room/i.test(opt.name ?? ""),
  );
  if (nonSharing.length < 2) return false;
  const impliedRoomTotals = nonSharing.map(
    (opt) => (opt.sellingPricePerNight ?? 0) * (opt.capacity ?? 1),
  );
  const minTotal = Math.min(...impliedRoomTotals);
  const maxTotal = Math.max(...impliedRoomTotals);
  return minTotal > 0 && (maxTotal - minTotal) / maxTotal <= 0.12;
}

export function normalizeWholeRoomNightlyPkr(
  options: ReadonlyArray<{
    name?: string;
    sellingPricePerNight?: number;
    capacity?: number;
  }>,
  picked: { name?: string; sellingPricePerNight?: number; capacity?: number },
): number {
  const rawPrice = picked.sellingPricePerNight ?? 0;
  if (rawPrice <= 0) return 0;
  if (isTieredPerPersonSuitePool(options) && (picked.capacity ?? 1) > 1) {
    return Math.round(rawPrice * (picked.capacity ?? 1));
  }
  return Math.round(rawPrice);
}

export function selectRoomOption(
  options: HotelRoomOption[],
  roomMode: "sharing" | "separate" = "sharing",
): HotelRoomOption | null {
  if (options.length === 0) return null;
  if (roomMode === "sharing") {
    const sharing = options.find((o) => isPerPersonRoomOption(o));
    if (sharing && sharing.sellingPricePerNight > 0) return sharing;
  } else {
    const sep = options.find((o) => !isPerPersonRoomOption(o));
    if (sep && sep.sellingPricePerNight > 0) return sep;
  }
  return options.find((o) => o.sellingPricePerNight > 0) ?? options[0] ?? null;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const baseMs = Date.parse(`${isoDate}T00:00:00Z`);
  return new Date(baseMs + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

function resolveHotelPoolForDate(
  hotel: HotelRecord,
  dateIso?: string,
): HotelRoomOption[] {
  if (dateIso && hotel.rateSlabs.length > 0) {
    const slab = hotel.rateSlabs.find(
      (s) =>
        Boolean(s.fromDate && s.toDate) &&
        dateIso >= s.fromDate &&
        dateIso <= s.toDate &&
        s.roomOptions.length > 0,
    );
    if (slab) return slab.roomOptions;
  }
  return hotel.roomOptions;
}

function findHotelRoomQuote(
  hotel: HotelRecord,
  roomMode: "sharing" | "separate",
  checkInDate?: string,
): { optionName: string; nightlyPkr: number; capacity: number; isPerPerson: boolean } | null {
  const pool = resolveHotelPoolForDate(hotel, checkInDate);
  const picked = selectRoomOption(pool, roomMode);
  if (!picked || picked.sellingPricePerNight <= 0) return null;
  const isPerPerson = isPerPersonRoomOption(picked);
  const nightlyPkr = isPerPerson
    ? Math.round(picked.sellingPricePerNight)
    : normalizeWholeRoomNightlyPkr(pool, picked);
  return {
    optionName: picked.name,
    nightlyPkr,
    capacity: picked.capacity,
    isPerPerson,
  };
}

function computeProratedHotelStayCost(params: {
  hotel: HotelRecord;
  roomMode: "sharing" | "separate";
  nights: number;
  startDateIso?: string;
  billablePax: number;
  roomsCount: number;
}): {
  optionName: string | null;
  nightlyPkr: number | null;
  totalPkr: number;
} {
  const { hotel, roomMode, nights, startDateIso, billablePax, roomsCount } = params;
  if (nights <= 0) {
    const sample = findHotelRoomQuote(hotel, roomMode, startDateIso);
    return {
      optionName: sample?.optionName ?? null,
      nightlyPkr: sample?.nightlyPkr ?? null,
      totalPkr: 0,
    };
  }

  if (!startDateIso || !isValidIsoCalendarDate(startDateIso)) {
    const quote = findHotelRoomQuote(hotel, roomMode);
    if (!quote) return { optionName: null, nightlyPkr: null, totalPkr: 0 };
    const units = quote.isPerPerson ? billablePax : roomsCount;
    return {
      optionName: quote.optionName,
      nightlyPkr: quote.nightlyPkr,
      totalPkr: quote.nightlyPkr * nights * units,
    };
  }

  let totalPkr = 0;
  let firstOptionName: string | null = null;
  let quotedNightCount = 0;

  for (let offset = 0; offset < nights; offset++) {
    const nightIso = addDaysIso(startDateIso, offset);
    const quote = findHotelRoomQuote(hotel, roomMode, nightIso);
    if (!quote) continue;
    if (firstOptionName === null) firstOptionName = quote.optionName;
    const units = quote.isPerPerson ? billablePax : roomsCount;
    totalPkr += quote.nightlyPkr * units;
    quotedNightCount += 1;
  }

  const effectiveUnits = findHotelRoomQuote(hotel, roomMode, startDateIso)?.isPerPerson
    ? billablePax
    : roomsCount;
  const avgNightlyPkr =
    quotedNightCount > 0
      ? Math.round(totalPkr / (quotedNightCount * Math.max(1, effectiveUnits)))
      : null;

  return {
    optionName: firstOptionName,
    nightlyPkr: avgNightlyPkr,
    totalPkr,
  };
}

export async function getCalculatorCatalog(input: { city?: string; refresh?: boolean } = {}) {
  const catalog = await fetchCalculatorCatalogs(input.refresh ?? false);
  const cityQ = input.city?.trim().toLowerCase();

  const hotels = catalog.hotels
    .filter((h) => h.isActive && (!cityQ || h.city.toLowerCase().includes(cityQ)))
    .map((h) => ({
      name: h.hotelName || h.name,
      city: h.city,
      country: h.country,
      rating: h.rating ?? null,
      distance: h.distance ?? null,
      mapUrl: h.mapUrl ?? h.location?.mapUrl ?? null,
      roomOptions: h.roomOptions.map((r) => ({
        name: r.name,
        capacity: r.capacity,
        sellingPricePerNight: r.sellingPricePerNight,
      })),
    }));

  const activeTransports = catalog.transports
    .filter((t) => t.status.toLowerCase() === "active")
    .map((t) => ({
      vehicle: t.selectTransport,
      route: t.route,
      sellingRate: t.sellingRate,
    }));

  return {
    sourceUrl: `${TFC_BASE_URL}/dashboard/umrah-calculator`,
    fetchedAtPkt: catalog.fetchedAtPkt,
    cacheHit: catalog.cacheHit,
    cacheAgeSeconds: catalog.cacheAgeSeconds,
    umrahVisas: catalog.umrahVisas.map((v) => ({
      visaName: v.visaName,
      adultSelling: v.adultVisaSelling,
      childSelling: v.childVisaSelling,
      infantSelling: v.infantVisaSelling,
    })),
    hotelsCount: hotels.length,
    hotels,
    transportVehicles: [...new Set(activeTransports.map((t) => t.vehicle))].sort(),
    transportsCount: activeTransports.length,
    transports: activeTransports,
    tourVisas: catalog.tourVisas.map((v) => ({
      country: v.country,
      visaTitle: v.visaTitle,
      adultSellingPrice: v.adultSellingPrice,
      childSellingPrice: v.childSellingPrice,
      infantSellingPrice: v.infantSellingPrice,
    })),
  };
}

export interface UmrahCalculatorInput {
  adults: number;
  children?: number;
  infants?: number;
  makkahNights: number;
  madinahNights: number;
  roomMode?: "sharing" | "separate";
  makkahHotelQuery?: string;
  madinahHotelQuery?: string;
  roomsCount?: number;
  checkInDate?: string;
  withTransportVisa?: boolean;
  privateTransportRoute?: string;
  vehicleType?: string;
  markupPkr?: number;
  markupPercent?: number;
  refresh?: boolean;
}

export async function calculateUmrahLandCost(input: UmrahCalculatorInput) {
  const catalog = await fetchCalculatorCatalogs(input.refresh ?? false, {
    includeTourVisas: false,
  });
  const children = input.children ?? 0;
  const infants = input.infants ?? 0;
  const billablePax = Math.max(1, input.adults + children);
  const roomMode = input.roomMode ?? "sharing";
  const roomsCount = input.roomsCount ?? 1;

  const visa =
    catalog.umrahVisas.find((v) =>
      input.withTransportVisa === false
        ? /without/i.test(v.visaName)
        : !/without/i.test(v.visaName) && /with/i.test(v.visaName),
    ) ?? catalog.umrahVisas[0];

  const visaNetPkr = visa
    ? input.adults * visa.adultVisaSelling +
      children * visa.childVisaSelling +
      infants * visa.infantVisaSelling
    : 0;

  const pickHotel = (cityRegex: RegExp, query?: string): HotelRecord | undefined => {
    const inCity = catalog.hotels.filter((h) => h.isActive && cityRegex.test(h.city));
    if (query) {
      const q = query.toLowerCase();
      const matched = inCity.find((h) => (h.hotelName || h.name).toLowerCase().includes(q));
      if (matched) return matched;
    }
    // Prefer hotels that actually offer the requested roomMode (e.g. Sharing) when no hotel query is given.
    const withRequestedMode = inCity.find((h) => {
      const quote = findHotelRoomQuote(h, roomMode, input.checkInDate);
      return quote && (roomMode === "sharing" ? quote.isPerPerson : !quote.isPerPerson);
    });
    return withRequestedMode ?? inCity[0];
  };

  const makkahHotel = pickHotel(/makk?ah|mecca/i, input.makkahHotelQuery);
  const madinahHotel = pickHotel(/madin|medin/i, input.madinahHotelQuery);

  const makkahCheckInIso =
    input.checkInDate && isValidIsoCalendarDate(input.checkInDate)
      ? input.checkInDate
      : undefined;
  const madinahCheckInIso = makkahCheckInIso
    ? addDaysIso(makkahCheckInIso, Math.max(0, input.makkahNights))
    : undefined;

  const makkahStay = makkahHotel
    ? computeProratedHotelStayCost({
        hotel: makkahHotel,
        roomMode,
        nights: input.makkahNights,
        startDateIso: makkahCheckInIso,
        billablePax,
        roomsCount,
      })
    : null;
  const madinahStay = madinahHotel
    ? computeProratedHotelStayCost({
        hotel: madinahHotel,
        roomMode,
        nights: input.madinahNights,
        startDateIso: madinahCheckInIso,
        billablePax,
        roomsCount,
      })
    : null;

  const makkahTotalPkr = makkahStay?.totalPkr ?? 0;
  const madinahTotalPkr = madinahStay?.totalPkr ?? 0;

  const transport =
    input.privateTransportRoute || input.vehicleType
      ? catalog.transports.find((t) => {
          if (t.status.toLowerCase() !== "active") return false;
          const routeOk =
            !input.privateTransportRoute ||
            t.route.toLowerCase().includes(input.privateTransportRoute.toLowerCase());
          const vehicleOk =
            !input.vehicleType ||
            t.selectTransport.toLowerCase().includes(input.vehicleType.toLowerCase());
          return routeOk && vehicleOk;
        })
      : undefined;
  const transportNetPkr = transport?.sellingRate ?? 0;

  const totalLandNetPkr = visaNetPkr + makkahTotalPkr + madinahTotalPkr + transportNetPkr;
  const perPersonLandNetPkr = Math.round(totalLandNetPkr / billablePax);

  const markup: MarkupOptions = {
    markupPkr: input.markupPkr,
    markupPercent: input.markupPercent,
  };
  const perPersonPriced = applyAlRamlahMarkup(perPersonLandNetPkr, markup);
  const totalPriced = applyAlRamlahMarkup(totalLandNetPkr, {
    markupPercent: input.markupPercent,
    markupPkr: input.markupPkr ? input.markupPkr * billablePax : undefined,
  });

  return {
    sourceUrl: `${TFC_BASE_URL}/dashboard/umrah-calculator`,
    fetchedAtPkt: catalog.fetchedAtPkt,
    cacheHit: catalog.cacheHit,
    cacheAgeSeconds: catalog.cacheAgeSeconds,
    party: { adults: input.adults, children, infants, roomMode, roomsCount },
    breakdown: {
      visaName: visa?.visaName ?? null,
      visaNetPkr,
      makkahHotel: makkahHotel
        ? {
            name: makkahHotel.hotelName || makkahHotel.name,
            roomOption: makkahStay?.optionName ?? null,
            nights: input.makkahNights,
            nightlyPkr: makkahStay?.nightlyPkr ?? null,
            totalPkr: makkahTotalPkr,
          }
        : null,
      madinahHotel: madinahHotel
        ? {
            name: madinahHotel.hotelName || madinahHotel.name,
            roomOption: madinahStay?.optionName ?? null,
            nights: input.madinahNights,
            nightlyPkr: madinahStay?.nightlyPkr ?? null,
            totalPkr: madinahTotalPkr,
          }
        : null,
      privateTransport: transport
        ? {
            vehicle: transport.selectTransport,
            route: transport.route,
            totalPkr: transportNetPkr,
          }
        : null,
    },
    totals: {
      totalLandNetPkr,
      totalLandRetailPkr: totalPriced.retailPkr,
      perPersonLandNetPkr,
      perPersonLandRetailPkr: perPersonPriced.retailPkr,
    },
  };
}

export interface TourCalculatorInput {
  country: string;
  visaQuery?: string;
  visaDurationDays?: number;
  adults: number;
  children?: number;
  infants?: number;
  nights?: number;
  hotelQuery?: string;
  roomsCount?: number;
  markupPkr?: number;
  markupPercent?: number;
  refresh?: boolean;
}

export async function calculateTourCost(input: TourCalculatorInput) {
  const catalog = await fetchCalculatorCatalogs(input.refresh ?? false);
  const children = input.children ?? 0;
  const infants = input.infants ?? 0;
  const nights = input.nights ?? 0;
  const roomsCount = input.roomsCount ?? 1;

  const qCountry = input.country.trim().toLowerCase();
  const countryMatches = catalog.tourVisas.filter(
    (v) =>
      v.country.toLowerCase().includes(qCountry) ||
      v.visaTitle.toLowerCase().includes(qCountry),
  );

  const visa =
    countryMatches.find((v) => {
      if (input.visaDurationDays !== undefined) {
        return new RegExp(`\\b${input.visaDurationDays}\\s*days?\\b`, "i").test(v.visaTitle);
      }
      if (input.visaQuery) {
        return v.visaTitle.toLowerCase().includes(input.visaQuery.toLowerCase());
      }
      return true;
    }) ?? countryMatches[0];

  const visaNetPkr = visa
    ? input.adults * visa.adultSellingPrice +
      children * visa.childSellingPrice +
      infants * visa.infantSellingPrice
    : 0;

  const hotel = catalog.hotels.find(
    (h) =>
      h.isActive &&
      (h.country.toLowerCase().includes(qCountry) ||
        h.city.toLowerCase().includes(qCountry) ||
        (input.hotelQuery &&
          (h.hotelName || h.name).toLowerCase().includes(input.hotelQuery.toLowerCase()))),
  );
  const hotelQuote = hotel ? findHotelRoomQuote(hotel, "separate") : null;
  const hotelTotalPkr = hotelQuote && nights > 0 ? hotelQuote.nightlyPkr * nights * roomsCount : 0;

  const totalNetPkr = visaNetPkr + hotelTotalPkr;
  const billablePax = Math.max(1, input.adults + children);
  const totalPriced = applyAlRamlahMarkup(totalNetPkr, {
    markupPercent: input.markupPercent,
    markupPkr: input.markupPkr ? input.markupPkr * billablePax : undefined,
  });

  return {
    sourceUrl: `${TFC_BASE_URL}/dashboard/tour-calculator`,
    fetchedAtPkt: catalog.fetchedAtPkt,
    cacheHit: catalog.cacheHit,
    cacheAgeSeconds: catalog.cacheAgeSeconds,
    availableVisasForCountry: countryMatches.map((v) => ({
      country: v.country,
      visaTitle: v.visaTitle,
      adultSellingPrice: v.adultSellingPrice,
    })),
    matchedVisa: visa
      ? { title: visa.visaTitle, country: visa.country, totalNetPkr: visaNetPkr }
      : null,
    matchedHotel: hotel
      ? {
          name: hotel.hotelName || hotel.name,
          nights,
          nightlyPkr: hotelQuote?.nightlyPkr ?? null,
          totalPkr: hotelTotalPkr,
        }
      : null,
    totals: {
      totalNetPkr,
      totalRetailPkr: totalPriced.retailPkr,
    },
  };
}

export async function comparePackageVsDiy(input: {
  gateway?: string;
  dateFrom?: string;
  dateTo?: string;
  makkahNights: number;
  madinahNights: number;
  adults?: number;
  roomType?: "sharing" | "quad" | "triple" | "double";
  markupPkr?: number;
  refresh?: boolean;
}) {
  const adults = input.adults ?? 1;
  const roomType = input.roomType ?? "sharing";
  const totalDays = input.makkahNights + input.madinahNights;

  const pkgRes = await searchUmrahPackages({
    gateway: input.gateway,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    minDays: Math.max(1, totalDays - 2),
    maxDays: totalDays + 2,
    roomTypes: [roomType],
    markupPkr: input.markupPkr,
    limit: 3,
    refresh: input.refresh,
  });
  const ticketRes = await searchGroupTickets({
    category: "UMRAH",
    origin: input.gateway,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    minSeats: adults,
    markupPkr: input.markupPkr,
    limit: 3,
    refresh: input.refresh,
  });
  const landRes = await calculateUmrahLandCost({
    adults,
    makkahNights: input.makkahNights,
    madinahNights: input.madinahNights,
    roomMode: roomType === "sharing" ? "sharing" : "separate",
    markupPkr: input.markupPkr,
    refresh: input.refresh,
  });

  const bestPkg = pkgRes.results[0] ?? null;
  const bestTicket = ticketRes.results[0] ?? null;
  const bestPkgPerPersonNet = bestPkg?.roomRates[roomType]?.tfcNetPkr ?? null;
  const diyPerPersonNet =
    bestTicket?.adultNetPkr !== null && bestTicket?.adultNetPkr !== undefined
      ? bestTicket.adultNetPkr + landRes.totals.perPersonLandNetPkr
      : null;

  const verdict =
    bestPkgPerPersonNet !== null && diyPerPersonNet !== null
      ? bestPkgPerPersonNet <= diyPerPersonNet
        ? `Full Umrah Package (${bestPkg?.packageName}) is cheaper by PKR ${(diyPerPersonNet - bestPkgPerPersonNet).toLocaleString("en-US")}/person.`
        : `DIY (Umrah Calculator Land + Group Ticket) is cheaper by PKR ${(bestPkgPerPersonNet - diyPerPersonNet).toLocaleString("en-US")}/person.`
      : "Insufficient paired inventory to compute exact savings.";

  return {
    fetchedAtPkt: formatPktTimestamp(),
    verdict,
    bestFullPackage: bestPkg
      ? {
          id: bestPkg.id,
          packageName: bestPkg.packageName,
          days: bestPkg.days,
          roomType,
          perPersonNetPkr: bestPkgPerPersonNet,
          perPersonRetailPkr: bestPkg.roomRates[roomType]?.retailPkr ?? null,
        }
      : null,
    diyEstimate: {
      bestGroupTicket: bestTicket
        ? {
            id: bestTicket.id,
            source: bestTicket.source,
            sector: bestTicket.sector,
            airline: bestTicket.airlineCanonical,
            departureDate: bestTicket.departureDate,
            adultNetPkr: bestTicket.adultNetPkr,
          }
        : null,
      roomModeUsed: roomType === "sharing" ? "sharing" : "separate",
      perPersonLandNetPkr: landRes.totals.perPersonLandNetPkr,
      combinedPerPersonNetPkr: diyPerPersonNet,
    },
  };
}
