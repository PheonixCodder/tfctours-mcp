import { z } from "zod";
import { TFC_BASE_URL } from "../chrome.js";
import {
  KSA_AIRPORTS,
  buildFlightSectorSummary,
  cleanTfcHotelName,
  normalizeAirlineName,
  normalizeAirportCode,
  normalizeRoomType,
  resolveAirlineIataCode,
  type CanonicalRoomType,
} from "../domain/aliases.js";
import {
  applyAlRamlahMarkup,
  computeFamilyPricing,
  computeMixedRoomPricing,
  isShuttleHotel,
  normalizeTfcNetPkr,
  parseDistanceMeters,
  parseSingleBaggageKg,
  type FamilyParty,
  type MarkupOptions,
  type RoomAllocationItem,
  type TimeWindow,
} from "../domain/pricing.js";
import {
  filterAndRankPackages,
  groupPackagesByFlight,
  type NormalizedFlightLeg,
  type NormalizedHotelStay,
  type NormalizedUmrahPackage,
  type PackageSearchFilters,
  type WeekdayShort,
} from "../domain/ranking.js";
import { logger } from "../logger.js";
import {
  diffIsoCalendarDays,
  formatPktTimestamp,
  isValidIsoCalendarDate,
} from "../platform.js";
import { tfcApiGetJson } from "./api.js";
import { TfcCooldownError } from "./pacing.js";

const CACHE_TTL_MS = 180_000;

const rawFlightSchema = z.object({
  airline: z.string().nullable().optional().transform((v) => v ?? ""),
  flightNo: z.string().nullable().optional().transform((v) => v ?? ""),
  depDate: z.string().nullable().optional().transform((v) => v ?? ""),
  depTime: z.string().nullable().optional().transform((v) => v ?? ""),
  arrDate: z.string().nullable().optional().transform((v) => v ?? ""),
  arrTime: z.string().nullable().optional().transform((v) => v ?? ""),
  sectorFrom: z.string().nullable().optional().transform((v) => v ?? ""),
  sectorTo: z.string().nullable().optional().transform((v) => v ?? ""),
  baggage: z.string().nullable().optional().transform((v) => v ?? ""),
  meal: z.string().nullable().optional().transform((v) => v ?? ""),
});

const rawHotelSchema = z.object({
  name: z.string().nullable().optional().transform((v) => v ?? ""),
  rating: z.number().nullable().optional(),
  checkIn: z.string().nullable().optional(),
  checkOut: z.string().nullable().optional(),
  nights: z.number().nullable().optional().transform((v) => v ?? undefined),
  nightCount: z.number().nullable().optional().transform((v) => v ?? undefined),
  location: z
    .object({
      city: z.string().nullable().optional().transform((v) => v ?? ""),
      distance: z.union([z.string(), z.number()]).nullable().optional(),
      mapUrl: z.string().nullable().optional(),
    })
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
});

const rawPackageSchema = z.object({
  _id: z.string().nullable().optional().transform((v) => v ?? undefined),
  id: z.string().nullable().optional().transform((v) => v ?? undefined),
  packageName: z.string().nullable().optional().transform((v) => v || "Unnamed Package"),
  packageSource: z.string().nullable().optional().transform((v) => v || "local-db"),
  days: z.number().nullable().optional().transform((v) => v ?? 0),
  availableRooms: z.number().nullable().optional().transform((v) => v ?? 0),
  internalStatus: z.string().nullable().optional().transform((v) => v || "Public"),
  flights: z.array(rawFlightSchema).nullable().optional().transform((v) => v ?? []),
  hotels: z.array(rawHotelSchema).nullable().optional().transform((v) => v ?? []),
  transports: z
    .array(
      z.object({
        route: z.string().nullable().optional().transform((v) => v ?? ""),
        transportType: z.string().nullable().optional().transform((v) => v ?? ""),
      }),
    )
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  visa: z
    .object({
      visaType: z.string().nullable().optional().transform((v) => v ?? undefined),
      withTransport: z.boolean().nullable().optional().transform((v) => v ?? undefined),
    })
    .nullable()
    .optional(),
  selectedGroupTicketId: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v?.trim() || null),
  packageTotals: z
    .object({
      double: z.number().nullable().optional(),
      triple: z.number().nullable().optional(),
      quad: z.number().nullable().optional(),
      shared: z.number().nullable().optional(),
      quint: z.number().nullable().optional(),
      childWithoutBed: z.number().nullable().optional(),
      infant: z.number().nullable().optional(),
      incentive: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
  rooms: z
    .object({
      sharing: z.number().nullable().optional(),
      quad: z.number().nullable().optional(),
      quint: z.number().nullable().optional(),
      triple: z.number().nullable().optional(),
      double: z.number().nullable().optional(),
      childWithoutPackage: z.number().nullable().optional(),
      InfantWithoutPackage: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
});

const rawPackagesEnvelopeSchema = z.object({
  success: z.boolean().optional(),
  data: z.array(z.unknown()),
  meta: z.record(z.string(), z.unknown()).optional(),
});

export type RawPackage = z.infer<typeof rawPackageSchema>;

let cachedPackages: { fetchedAt: number; fetchedAtPkt: string; items: RawPackage[] } | null = null;

export function clearUmrahPackagesCache(): void {
  cachedPackages = null;
}

export function isPublicUmrahPackage(pkg: { internalStatus?: string | null }): boolean {
  return (pkg.internalStatus ?? "Public").trim().toLowerCase() === "public";
}

function isoDateOnly(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  const iso = m?.[1] ?? null;
  return iso && isValidIsoCalendarDate(iso) ? iso : null;
}

function firstPositive(
  primary: number | null | undefined,
  fallback: number | null | undefined,
): number | null {
  if (typeof primary === "number" && Number.isFinite(primary) && primary > 0) {
    return primary;
  }
  if (typeof fallback === "number" && Number.isFinite(fallback) && fallback > 0) {
    return fallback;
  }
  return null;
}

function summarizeCityHotelStay(cityHotels: NormalizedHotelStay[]): NormalizedHotelStay | null {
  if (cityHotels.length === 0) return null;
  const lead = cityHotels[0]!;
  if (cityHotels.length === 1) return lead;

  const uniqueKeys = new Set(
    cityHotels.map((h) => cleanTfcHotelName(h.name).toLowerCase() || h.name.trim().toLowerCase()),
  );
  if (uniqueKeys.size <= 1) {
    return lead;
  }

  const combinedName = cityHotels
    .map((h) => {
      const clean = cleanTfcHotelName(h.name) || h.name.trim();
      return h.nights > 0 ? `${clean} (${h.nights}N)` : clean;
    })
    .join(" + ");
  const distances = cityHotels
    .map((h) => h.distanceMeters)
    .filter((d): d is number => d !== null);
  const ratings = cityHotels
    .map((h) => h.rating)
    .filter((r): r is number => r !== null);

  return {
    ...lead,
    name: combinedName,
    rating: ratings.length > 0 ? Math.min(...ratings) : lead.rating,
    distanceMeters: distances.length > 0 ? Math.max(...distances) : lead.distanceMeters,
    isShuttle: cityHotels.some((h) => h.isShuttle),
    mapUrl: lead.mapUrl ?? cityHotels.find((h) => h.mapUrl)?.mapUrl ?? null,
    nights: cityHotels.reduce((s, h) => s + h.nights, 0),
  };
}

export function normalizeRawPackage(
  raw: RawPackage,
  markup: MarkupOptions = {},
  party?: FamilyParty,
  preferredRoomType?: CanonicalRoomType,
  roomAllocations?: RoomAllocationItem[],
  liveTicketSeatsById?: ReadonlyMap<string, number>,
): NormalizedUmrahPackage {
  const id = raw._id ?? raw.id ?? raw.packageName;
  const flights: NormalizedFlightLeg[] = raw.flights.map((f) => {
    const rawAirline = f.airline.trim();
    const resolvedIata = resolveAirlineIataCode(
      rawAirline || null,
      f.flightNo,
      null,
    );
    const normalizedNamed = rawAirline ? normalizeAirlineName(rawAirline) : "";
    const airlineCanonical =
      (normalizedNamed && normalizedNamed.toLowerCase() !== "unknown"
        ? normalizedNamed
        : "") || (resolvedIata ? normalizeAirlineName(resolvedIata) : "");
    return {
      airline: rawAirline || airlineCanonical,
      airlineCanonical,
      flightNo: f.flightNo,
      depDate: isoDateOnly(f.depDate) ?? "",
      depTime: f.depTime,
      arrDate: isoDateOnly(f.arrDate) ?? "",
      arrTime: f.arrTime,
      sectorFrom: normalizeAirportCode(f.sectorFrom),
      sectorTo: normalizeAirportCode(f.sectorTo),
      baggage: f.baggage,
      baggageKg: parseSingleBaggageKg(f.baggage),
      meal: f.meal,
    };
  });

  const firstLeg = flights[0];
  const lastLeg = flights[flights.length - 1];
  const ksaInboundLeg =
    flights.find((f) => KSA_AIRPORTS.has(f.sectorTo)) ?? firstLeg;
  const ksaReturnLeg =
    flights.length >= 2
      ? (flights.slice(1).find((f) => KSA_AIRPORTS.has(f.sectorFrom)) ?? lastLeg)
      : undefined;

  const gateway = firstLeg?.sectorFrom ?? null;
  const landingAirport = ksaInboundLeg?.sectorTo ?? null;
  const sectorPattern =
    flights.length > 0 ? buildFlightSectorSummary(flights) : "";

  const hotels: NormalizedHotelStay[] = raw.hotels.map((h) => {
    const distanceMeters =
      parseDistanceMeters(h.location?.distance) ?? parseDistanceMeters(h.name);
    const checkIn = isoDateOnly(h.checkIn);
    const checkOut = isoDateOnly(h.checkOut);
    const rawNights = h.nights ?? h.nightCount;
    const derivedNights =
      rawNights !== undefined && rawNights > 0
        ? Math.round(rawNights)
        : checkIn && checkOut
          ? Math.max(0, diffIsoCalendarDays(checkIn, checkOut) ?? 0)
          : 0;

    return {
      city: h.location?.city ?? "",
      name: h.name,
      rating: h.rating ?? null,
      distanceMeters,
      isShuttle: isShuttleHotel(h.name, distanceMeters),
      mapUrl: h.location?.mapUrl ?? null,
      checkIn,
      checkOut,
      nights: derivedNights,
    };
  });

  const classifyHotelCity = (h: NormalizedHotelStay): "makkah" | "madinah" | null => {
    const city = h.city.trim();
    if (/makk?ah|mecca/i.test(city)) return "makkah";
    if (/madin|medin/i.test(city)) return "madinah";
    if (/makk?ah|mecca/i.test(h.name) && !/madin|medin/i.test(h.name)) return "makkah";
    if (/madin|medin/i.test(h.name)) return "madinah";
    return null;
  };

  const makkahHotels = hotels.filter((h) => classifyHotelCity(h) === "makkah");
  const madinahHotels = hotels.filter((h) => classifyHotelCity(h) === "madinah");
  const makkahNights = makkahHotels.reduce((s, h) => s + h.nights, 0);
  const madinahNights = madinahHotels.reduce((s, h) => s + h.nights, 0);

  const firstCityClass = hotels[0] ? classifyHotelCity(hotels[0]) : null;
  const firstCity: "Makkah" | "Madinah" | null =
    firstCityClass === "makkah"
      ? "Makkah"
      : firstCityClass === "madinah"
        ? "Madinah"
        : null;

  const incentivePkr =
    raw.packageTotals?.incentive && raw.packageTotals.incentive > 0
      ? Math.round(raw.packageTotals.incentive)
      : 0;

  // Apply incentive ONLY onto packageTotals-sourced selling rates; NEVER subtract it from raw.rooms.* fallback (E-112).
  const pickAdultNet = (
    primary: number | null | undefined,
    fallback: number | null | undefined,
  ): number | null => {
    if (typeof primary === "number" && Number.isFinite(primary) && primary > 0) {
      return normalizeTfcNetPkr(primary, incentivePkr);
    }
    if (typeof fallback === "number" && Number.isFinite(fallback) && fallback > 0) {
      return normalizeTfcNetPkr(fallback, 0);
    }
    return null;
  };

  const roomRates: Record<CanonicalRoomType, ReturnType<typeof applyAlRamlahMarkup>> = {
    sharing: applyAlRamlahMarkup(pickAdultNet(raw.packageTotals?.shared, raw.rooms?.sharing), markup),
    quint: applyAlRamlahMarkup(pickAdultNet(raw.packageTotals?.quint, raw.rooms?.quint), markup),
    quad: applyAlRamlahMarkup(pickAdultNet(raw.packageTotals?.quad, raw.rooms?.quad), markup),
    triple: applyAlRamlahMarkup(pickAdultNet(raw.packageTotals?.triple, raw.rooms?.triple), markup),
    double: applyAlRamlahMarkup(pickAdultNet(raw.packageTotals?.double, raw.rooms?.double), markup),
  };

  const childWithoutBedNetPkr = normalizeTfcNetPkr(
    firstPositive(raw.packageTotals?.childWithoutBed, raw.rooms?.childWithoutPackage),
    0,
  );
  const infantNetPkr = normalizeTfcNetPkr(
    firstPositive(raw.packageTotals?.infant, raw.rooms?.InfantWithoutPackage),
    0,
  );

  const selectedTicketId = raw.selectedGroupTicketId ?? null;
  const matchedLiveSeats =
    selectedTicketId && liveTicketSeatsById?.has(selectedTicketId)
      ? liveTicketSeatsById.get(selectedTicketId)!
      : null;
  const liveTicketSeats =
    matchedLiveSeats !== null
      ? raw.availableRooms === 0
        ? 0
        : Math.max(0, Math.round(matchedLiveSeats))
      : null;

  const pkg: NormalizedUmrahPackage = {
    id,
    packageName: raw.packageName,
    packageSource: raw.packageSource,
    internalStatus: raw.internalStatus,
    selectedGroupTicketId: selectedTicketId,
    ...(liveTicketSeats !== null ? { liveTicketSeats } : {}),
    days: raw.days,
    availableRooms: raw.availableRooms,
    departureDate: (firstLeg?.depDate || null) ?? null,
    returnDate:
      (ksaReturnLeg?.depDate || lastLeg?.depDate || null) ?? null,
    gateway,
    landingAirport,
    sectorPattern,
    airline: firstLeg?.airline ?? "",
    airlineCanonical: firstLeg?.airlineCanonical ?? "",
    outboundBaggageKg: firstLeg?.baggageKg ?? null,
    returnBaggageKg:
      ksaReturnLeg?.baggageKg ?? lastLeg?.baggageKg ?? firstLeg?.baggageKg ?? null,
    firstCity,
    flights,
    hotels,
    makkahHotel: summarizeCityHotelStay(makkahHotels),
    madinahHotel: summarizeCityHotelStay(madinahHotels),
    makkahNights,
    madinahNights,
    transportRoute: raw.transports[0]?.route ?? null,
    visaIncluded:
      Boolean(raw.visa) || raw.packageSource.trim().toLowerCase() === "ecrm",
    visaWithTransport: raw.visa?.withTransport === true,
    incentivePkr,
    roomRates,
    childWithoutBedNetPkr,
    infantNetPkr,
  };

  if (party) {
    const rt = preferredRoomType ?? "quad";
    pkg.familyPricing = computeFamilyPricing({
      roomType: rt,
      adultNetPkr: roomRates[rt].tfcNetPkr,
      childWithoutBedNetPkr,
      infantNetPkr,
      party,
      markup,
    });
  }

  if (roomAllocations && roomAllocations.length > 0) {
    pkg.mixedRoomPricing = computeMixedRoomPricing(roomRates, roomAllocations);
  }

  return pkg;
}

export async function fetchRawUmrahPackages(refresh = false): Promise<{
  items: RawPackage[];
  fetchedAtPkt: string;
  cacheHit: boolean;
  cacheAgeSeconds: number;
}> {
  const now = Date.now();
  if (!refresh && cachedPackages && now - cachedPackages.fetchedAt < CACHE_TTL_MS) {
    return {
      items: cachedPackages.items,
      fetchedAtPkt: cachedPackages.fetchedAtPkt,
      cacheHit: true,
      cacheAgeSeconds: Math.round((now - cachedPackages.fetchedAt) / 1000),
    };
  }

  const rawJson = await tfcApiGetJson<unknown>("/api/umrahpackages/");
  const envelope = rawPackagesEnvelopeSchema.parse(rawJson);
  const items: RawPackage[] = [];
  for (let idx = 0; idx < envelope.data.length; idx++) {
    const parsedRow = rawPackageSchema.safeParse(envelope.data[idx]);
    if (parsedRow.success) {
      items.push(parsedRow.data);
    } else {
      logger.warn("Skipped malformed TFC package row", {
        index: idx,
        issues: parsedRow.error.issues.slice(0, 3).map((i) => i.message),
      });
    }
  }
  const fetchedAtPkt = formatPktTimestamp();
  cachedPackages = { fetchedAt: Date.now(), fetchedAtPkt, items };
  return {
    items,
    fetchedAtPkt,
    cacheHit: false,
    cacheAgeSeconds: 0,
  };
}

export interface SearchPackagesInput {
  gateway?: string;
  gateways?: string[];
  landingAirport?: string;
  airline?: string;
  airlines?: string[];
  dateFrom?: string;
  dateTo?: string;
  returnDateTo?: string;
  departureWeekdays?: WeekdayShort[];
  minDays?: number;
  maxDays?: number;
  minMakkahNights?: number;
  minMadinahNights?: number;
  firstCity?: "Makkah" | "Madinah";
  roomTypes?: string[];
  roomAllocations?: { roomType: string; persons: number }[];
  minBudgetPkr?: number;
  maxBudgetPkr?: number;
  maxNetPkr?: number;
  minMarginPkr?: number;
  maxMakkahDistanceMeters?: number;
  maxMadinahDistanceMeters?: number;
  distanceBandsMeters?: number[];
  excludeShuttle?: boolean;
  madinahWalkingOnly?: boolean;
  minHotelStars?: number;
  hotelQuery?: string;
  makkahHotelQuery?: string;
  madinahHotelQuery?: string;
  excludeHotelQuery?: string;
  makkahRoadQuery?: string;
  minOutboundBaggageKg?: number;
  minReturnBaggageKg?: number;
  departureTimeWindow?: TimeWindow;
  excludeLateNightReturn?: boolean;
  minRooms?: number;
  includePrivate?: boolean;
  adults?: number;
  childrenWithBed?: number;
  childrenWithoutBed?: number;
  infants?: number;
  markupPkr?: number;
  markupPercent?: number;
  groupByFlight?: boolean;
  sortBy?: "price_asc" | "price_desc" | "distance_asc" | "date_asc";
  limit?: number;
  refresh?: boolean;
}

export async function searchUmrahPackages(input: SearchPackagesInput) {
  const { items, fetchedAtPkt, cacheHit, cacheAgeSeconds } =
    await fetchRawUmrahPackages(input.refresh ?? false);
  const scopedItems = input.includePrivate ? items : items.filter(isPublicUmrahPackage);

  const normalizedRooms = (input.roomTypes ?? [])
    .map(normalizeRoomType)
    .filter((r): r is CanonicalRoomType => r !== null);

  const normalizedAllocations: RoomAllocationItem[] | undefined = input.roomAllocations
    ? input.roomAllocations
        .map((a) => {
          const rt = normalizeRoomType(a.roomType);
          return rt ? { roomType: rt, persons: a.persons } : null;
        })
        .filter((a): a is RoomAllocationItem => a !== null)
    : undefined;

  const markup: MarkupOptions = {
    markupPkr: input.markupPkr,
    markupPercent: input.markupPercent,
  };

  const party: FamilyParty | undefined =
    input.adults !== undefined ||
    input.childrenWithBed !== undefined ||
    input.childrenWithoutBed !== undefined ||
    input.infants !== undefined
      ? {
          adults: input.adults ?? 1,
          childrenWithBed: input.childrenWithBed ?? 0,
          childrenWithoutBed: input.childrenWithoutBed ?? 0,
          infants: input.infants ?? 0,
        }
      : undefined;

  const normalized = scopedItems.map((item) =>
    normalizeRawPackage(item, markup, party, normalizedRooms[0], normalizedAllocations),
  );

  const filters: PackageSearchFilters = {
    gateway: input.gateway ? normalizeAirportCode(input.gateway) : undefined,
    gateways: input.gateways?.map(normalizeAirportCode),
    landingAirport: input.landingAirport
      ? normalizeAirportCode(input.landingAirport)
      : undefined,
    airline: input.airline ? normalizeAirlineName(input.airline) : undefined,
    airlines: input.airlines?.map(normalizeAirlineName),
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    returnDateTo: input.returnDateTo,
    departureWeekdays: input.departureWeekdays,
    minDays: input.minDays,
    maxDays: input.maxDays,
    minMakkahNights: input.minMakkahNights,
    minMadinahNights: input.minMadinahNights,
    firstCity: input.firstCity,
    roomTypes: normalizedRooms.length > 0 ? normalizedRooms : undefined,
    minBudgetPkr: input.minBudgetPkr,
    maxBudgetPkr: input.maxBudgetPkr,
    maxNetPkr: input.maxNetPkr,
    minMarginPkr: input.minMarginPkr,
    maxMakkahDistanceMeters: input.maxMakkahDistanceMeters,
    maxMadinahDistanceMeters: input.maxMadinahDistanceMeters,
    distanceBandsMeters: input.distanceBandsMeters,
    excludeShuttle: input.excludeShuttle,
    madinahWalkingOnly: input.madinahWalkingOnly,
    minHotelStars: input.minHotelStars,
    hotelQuery: input.hotelQuery,
    makkahHotelQuery: input.makkahHotelQuery,
    madinahHotelQuery: input.madinahHotelQuery,
    excludeHotelQuery: input.excludeHotelQuery,
    makkahRoadQuery: input.makkahRoadQuery,
    minOutboundBaggageKg: input.minOutboundBaggageKg,
    minReturnBaggageKg: input.minReturnBaggageKg,
    departureTimeWindow: input.departureTimeWindow,
    excludeLateNightReturn: input.excludeLateNightReturn,
    minRooms: input.minRooms,
    sortBy: input.sortBy,
  };

  const { matches, nearMisses } = filterAndRankPackages(normalized, filters);
  const limit = input.limit === 0 ? matches.length : (input.limit ?? 20);
  const sliced = matches.slice(0, limit);

  return {
    sourceUrl: `${TFC_BASE_URL}/dashboard/all-groups`,
    fetchedAtPkt,
    cacheHit,
    cacheAgeSeconds,
    totalScanned: normalized.length,
    totalMatched: matches.length,
    results: sliced,
    ...(input.groupByFlight ? { groupedByFlight: groupPackagesByFlight(sliced) } : {}),
    nearMisses,
  };
}

export async function getUmrahPackageDetails(
  packageIdOrName: string,
  markup: MarkupOptions = {},
  refresh = false,
) {
  const { items, fetchedAtPkt, cacheHit, cacheAgeSeconds } =
    await fetchRawUmrahPackages(refresh);
  const publicItems = items.filter(isPublicUmrahPackage);
  const q = packageIdOrName.trim().toLowerCase();
  const found = publicItems.find(
    (p) =>
      p._id?.toLowerCase() === q ||
      p.id?.toLowerCase() === q ||
      p.packageName.toLowerCase() === q ||
      p.packageName.toLowerCase().includes(q),
  );
  if (!found) {
    throw new Error(`No Umrah package found matching "${packageIdOrName}".`);
  }
  return {
    sourceUrl: `${TFC_BASE_URL}/dashboard/all-groups`,
    fetchedAtPkt,
    cacheHit,
    cacheAgeSeconds,
    package: normalizeRawPackage(found, markup),
  };
}

export async function compareUmrahPackages(
  packageIds: string[],
  markup: MarkupOptions = {},
  party?: FamilyParty,
  preferredRoomType?: CanonicalRoomType,
  refresh = false,
  roomAllocations?: RoomAllocationItem[],
) {
  const { items, fetchedAtPkt, cacheHit, cacheAgeSeconds } =
    await fetchRawUmrahPackages(refresh);
  const normalized = items
    .filter(isPublicUmrahPackage)
    .map((item) =>
      normalizeRawPackage(item, markup, party, preferredRoomType, roomAllocations),
    );
  const selected = packageIds
    .map((id) => {
      const q = id.trim().toLowerCase();
      return normalized.find(
        (p) =>
          p.id.toLowerCase() === q ||
          p.packageName.toLowerCase() === q,
      );
    })
    .filter((p): p is NormalizedUmrahPackage => Boolean(p));

  return {
    sourceUrl: `${TFC_BASE_URL}/dashboard/all-groups`,
    fetchedAtPkt,
    cacheHit,
    cacheAgeSeconds,
    comparedCount: selected.length,
    packages: selected,
  };
}

export async function getInventorySummary(refresh = false) {
  const { items, fetchedAtPkt, cacheHit, cacheAgeSeconds } =
    await fetchRawUmrahPackages(refresh);
  const offersRaw = await tfcApiGetJson<{
    data?: { title?: string; name?: string; description?: string; price?: number }[];
  }>("/api/specialOffer/getSpecialOffers").catch((err: unknown) => {
    if (err instanceof TfcCooldownError) throw err;
    return { data: [] };
  });
  const normalized = items
    .filter(isPublicUmrahPackage)
    .map((item) => normalizeRawPackage(item));

  const gateways = [...new Set(normalized.map((p) => p.gateway).filter(Boolean))].sort();
  const airlines = [...new Set(normalized.map((p) => p.airlineCanonical).filter(Boolean))].sort();
  const departureDates = [...new Set(normalized.map((p) => p.departureDate).filter(Boolean))].sort();
  const durationsDays = [...new Set(normalized.map((p) => p.days).filter((d) => d > 0))].sort((a, b) => a - b);
  const makkahHotels = [...new Set(normalized.map((p) => p.makkahHotel?.name).filter(Boolean))].sort();
  const madinahHotels = [...new Set(normalized.map((p) => p.madinahHotel?.name).filter(Boolean))].sort();
  const specialOffers = (Array.isArray(offersRaw.data) ? offersRaw.data : []).map((o) => ({
    title: o.title ?? o.name ?? "Special Offer",
    price: o.price ?? null,
  }));

  return {
    sourceUrl: `${TFC_BASE_URL}/dashboard/all-groups`,
    fetchedAtPkt,
    cacheHit,
    cacheAgeSeconds,
    totalPackages: normalized.length,
    gateways,
    airlines,
    departureDates,
    durationsDays,
    makkahHotels,
    madinahHotels,
    specialOffers,
  };
}
