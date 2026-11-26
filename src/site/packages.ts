import { z } from "zod";
import { TFC_BASE_URL } from "../chrome.js";
import {
  normalizeAirlineName,
  normalizeAirportCode,
  normalizeRoomType,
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
import { formatPktTimestamp } from "../platform.js";
import { tfcApiGetJson } from "./api.js";

const CACHE_TTL_MS = 180_000;

const rawFlightSchema = z.object({
  airline: z.string().optional().default(""),
  flightNo: z.string().optional().default(""),
  depDate: z.string().optional().default(""),
  depTime: z.string().optional().default(""),
  arrDate: z.string().optional().default(""),
  arrTime: z.string().optional().default(""),
  sectorFrom: z.string().optional().default(""),
  sectorTo: z.string().optional().default(""),
  baggage: z.string().optional().default(""),
  meal: z.string().optional().default(""),
});

const rawHotelSchema = z.object({
  name: z.string().optional().default(""),
  rating: z.number().nullable().optional(),
  checkIn: z.string().nullable().optional(),
  checkOut: z.string().nullable().optional(),
  nights: z.number().optional(),
  nightCount: z.number().optional(),
  location: z
    .object({
      city: z.string().optional().default(""),
      distance: z.union([z.string(), z.number()]).nullable().optional(),
      mapUrl: z.string().nullable().optional(),
    })
    .optional(),
});

const rawPackageSchema = z.object({
  _id: z.string().optional(),
  id: z.string().optional(),
  packageName: z.string().optional().default("Unnamed Package"),
  packageSource: z.string().optional().default("local-db"),
  days: z.number().optional().default(0),
  availableRooms: z.number().optional().default(0),
  internalStatus: z.string().optional().default("Public"),
  flights: z.array(rawFlightSchema).optional().default([]),
  hotels: z.array(rawHotelSchema).optional().default([]),
  transports: z
    .array(
      z.object({
        route: z.string().optional().default(""),
        transportType: z.string().optional().default(""),
      }),
    )
    .optional()
    .default([]),
  visa: z
    .object({
      visaType: z.string().optional(),
      withTransport: z.boolean().optional(),
    })
    .nullable()
    .optional(),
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

const rawPackagesResponseSchema = z.object({
  success: z.boolean().optional(),
  data: z.array(rawPackageSchema).default([]),
  meta: z.record(z.string(), z.unknown()).optional(),
});

type RawPackage = z.infer<typeof rawPackageSchema>;

let cachedPackages: { fetchedAt: number; fetchedAtPkt: string; items: RawPackage[] } | null = null;

function isoDateOnly(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return m?.[1] ?? null;
}

export function normalizeRawPackage(
  raw: RawPackage,
  markup: MarkupOptions = {},
  party?: FamilyParty,
  preferredRoomType?: CanonicalRoomType,
  roomAllocations?: RoomAllocationItem[],
): NormalizedUmrahPackage {
  const id = raw._id ?? raw.id ?? raw.packageName;
  const flights: NormalizedFlightLeg[] = raw.flights.map((f) => ({
    airline: f.airline,
    airlineCanonical: normalizeAirlineName(f.airline),
    flightNo: f.flightNo,
    depDate: isoDateOnly(f.depDate) ?? f.depDate,
    depTime: f.depTime,
    arrDate: isoDateOnly(f.arrDate) ?? f.arrDate,
    arrTime: f.arrTime,
    sectorFrom: normalizeAirportCode(f.sectorFrom),
    sectorTo: normalizeAirportCode(f.sectorTo),
    baggage: f.baggage,
    baggageKg: parseSingleBaggageKg(f.baggage),
    meal: f.meal,
  }));

  const firstLeg = flights[0];
  const lastLeg = flights[flights.length - 1];
  const gateway = firstLeg?.sectorFrom ?? null;
  const landingAirport = firstLeg?.sectorTo ?? null;
  const sectorParts = flights.flatMap((f, idx) =>
    idx === 0 ? [f.sectorFrom, f.sectorTo] : [f.sectorTo],
  );
  const sectorPattern = sectorParts.join("-");

  const hotels: NormalizedHotelStay[] = raw.hotels.map((h) => {
    const distanceMeters = parseDistanceMeters(h.location?.distance ?? null);
    return {
      city: h.location?.city ?? "",
      name: h.name,
      rating: h.rating ?? null,
      distanceMeters,
      isShuttle: isShuttleHotel(h.name, distanceMeters),
      mapUrl: h.location?.mapUrl ?? null,
      checkIn: isoDateOnly(h.checkIn),
      checkOut: isoDateOnly(h.checkOut),
      nights: h.nights ?? h.nightCount ?? 0,
    };
  });

  const makkahHotels = hotels.filter((h) => /makk?ah|mecca/i.test(h.city) || /makk?ah/i.test(h.name));
  const madinahHotels = hotels.filter((h) => /madin|medin/i.test(h.city) || /madin/i.test(h.name));
  const makkahNights = makkahHotels.reduce((s, h) => s + h.nights, 0);
  const madinahNights = madinahHotels.reduce((s, h) => s + h.nights, 0);

  const firstHotelCity = hotels[0]?.city ?? "";
  const firstCity: "Makkah" | "Madinah" | null = /makk?ah/i.test(firstHotelCity)
    ? "Makkah"
    : /madin|medin/i.test(firstHotelCity)
      ? "Madinah"
      : null;

  const incentivePkr =
    raw.packageTotals?.incentive && raw.packageTotals.incentive > 0
      ? Math.round(raw.packageTotals.incentive)
      : 0;

  const pickNet = (primary: number | null | undefined, fallback: number | null | undefined) =>
    normalizeTfcNetPkr(primary && primary > 0 ? primary : fallback, incentivePkr);

  const roomRates: Record<CanonicalRoomType, ReturnType<typeof applyAlRamlahMarkup>> = {
    sharing: applyAlRamlahMarkup(pickNet(raw.packageTotals?.shared, raw.rooms?.sharing), markup),
    quint: applyAlRamlahMarkup(pickNet(raw.packageTotals?.quint, raw.rooms?.quint), markup),
    quad: applyAlRamlahMarkup(pickNet(raw.packageTotals?.quad, raw.rooms?.quad), markup),
    triple: applyAlRamlahMarkup(pickNet(raw.packageTotals?.triple, raw.rooms?.triple), markup),
    double: applyAlRamlahMarkup(pickNet(raw.packageTotals?.double, raw.rooms?.double), markup),
  };

  const childWithoutBedNetPkr = normalizeTfcNetPkr(
    raw.packageTotals?.childWithoutBed ?? raw.rooms?.childWithoutPackage,
    0,
  );
  const infantNetPkr = normalizeTfcNetPkr(
    raw.packageTotals?.infant ?? raw.rooms?.InfantWithoutPackage,
    0,
  );

  const pkg: NormalizedUmrahPackage = {
    id,
    packageName: raw.packageName,
    packageSource: raw.packageSource,
    days: raw.days,
    availableRooms: raw.availableRooms,
    departureDate: firstLeg?.depDate ?? null,
    returnDate: lastLeg?.depDate ?? null,
    gateway,
    landingAirport,
    sectorPattern,
    airline: firstLeg?.airline ?? "",
    airlineCanonical: firstLeg?.airlineCanonical ?? "",
    outboundBaggageKg: firstLeg?.baggageKg ?? null,
    returnBaggageKg: lastLeg?.baggageKg ?? firstLeg?.baggageKg ?? null,
    firstCity,
    flights,
    hotels,
    makkahHotel: makkahHotels[0] ?? null,
    madinahHotel: madinahHotels[0] ?? null,
    makkahNights,
    madinahNights,
    transportRoute: raw.transports[0]?.route ?? null,
    visaIncluded: Boolean(raw.visa),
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
  const parsed = rawPackagesResponseSchema.parse(rawJson);
  const fetchedAtPkt = formatPktTimestamp();
  cachedPackages = { fetchedAt: now, fetchedAtPkt, items: parsed.data };
  return {
    items: parsed.data,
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

  const normalized = items.map((item) =>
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
  const q = packageIdOrName.trim().toLowerCase();
  const found = items.find(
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
  const normalized = items.map((item) =>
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
  const [{ items, fetchedAtPkt, cacheHit, cacheAgeSeconds }, offersRaw] =
    await Promise.all([
      fetchRawUmrahPackages(refresh),
      tfcApiGetJson<{ data?: { title?: string; name?: string; description?: string; price?: number }[] }>(
        "/api/specialOffer/getSpecialOffers",
      ).catch(() => ({ data: [] })),
    ]);
  const normalized = items.map((item) => normalizeRawPackage(item));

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
