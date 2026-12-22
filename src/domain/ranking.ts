import type { CanonicalRoomType } from "./aliases.js";
import {
  classifyTimeWindow,
  type FamilyPricingBreakdown,
  type MixedRoomPricingBreakdown,
  type PricedTier,
  type TimeWindow,
} from "./pricing.js";

export type WeekdayShort = "Sun" | "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat";

export interface NormalizedFlightLeg {
  airline: string;
  airlineCanonical: string;
  flightNo: string;
  depDate: string;
  depTime: string;
  arrDate: string;
  arrTime: string;
  sectorFrom: string;
  sectorTo: string;
  baggage: string;
  baggageKg: number | null;
  meal: string;
}

export interface NormalizedHotelStay {
  city: string;
  name: string;
  rating: number | null;
  distanceMeters: number | null;
  isShuttle: boolean;
  mapUrl: string | null;
  checkIn: string | null;
  checkOut: string | null;
  nights: number;
}

export interface NormalizedUmrahPackage {
  id: string;
  packageName: string;
  packageSource: string;
  internalStatus: string;
  selectedGroupTicketId: string | null;
  liveTicketSeats?: number | null;
  days: number;
  availableRooms: number;
  departureDate: string | null;
  returnDate: string | null;
  gateway: string | null;
  landingAirport: string | null;
  sectorPattern: string;
  airline: string;
  airlineCanonical: string;
  outboundBaggageKg: number | null;
  returnBaggageKg: number | null;
  firstCity: "Makkah" | "Madinah" | null;
  flights: NormalizedFlightLeg[];
  hotels: NormalizedHotelStay[];
  makkahHotel: NormalizedHotelStay | null;
  madinahHotel: NormalizedHotelStay | null;
  makkahNights: number;
  madinahNights: number;
  transportRoute: string | null;
  visaIncluded: boolean;
  visaWithTransport?: boolean;
  incentivePkr: number;
  roomRates: Record<CanonicalRoomType, PricedTier>;
  childWithoutBedNetPkr: number | null;
  infantNetPkr: number | null;
  familyPricing?: FamilyPricingBreakdown;
  mixedRoomPricing?: MixedRoomPricingBreakdown;
  matchedRoomTypes?: CanonicalRoomType[];
  distanceBand?: string;
}

export interface PackageSearchFilters {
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
  roomTypes?: CanonicalRoomType[];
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
  sortBy?: "price_asc" | "price_desc" | "distance_asc" | "date_asc";
}

export interface NearMissDiagnostic {
  packageId: string;
  packageName: string;
  reasons: string[];
  lowestRetailPkr: number | null;
  makkahDistanceMeters: number | null;
}

export interface FlightGroupedPackages {
  flightKey: string;
  departureDate: string | null;
  returnDate: string | null;
  sectorPattern: string;
  airline: string;
  packageCount: number;
  packages: NormalizedUmrahPackage[];
}

const WEEKDAYS: readonly WeekdayShort[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function weekdayOfIsoDate(isoDate: string | null): WeekdayShort | null {
  if (!isoDate) return null;
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return WEEKDAYS[d.getUTCDay()] ?? null;
}

export function lowestAvailableRetail(
  pkg: NormalizedUmrahPackage,
  roomTypes: CanonicalRoomType[] = ["sharing", "quad", "triple", "double", "quint"],
): number | null {
  let min: number | null = null;
  for (const rt of roomTypes) {
    const val = pkg.roomRates[rt]?.retailPkr;
    if (val !== null && val !== undefined && (min === null || val < min)) {
      min = val;
    }
  }
  return min;
}

export function assignDistanceBand(
  distanceMeters: number | null,
  bands: number[],
): string | undefined {
  if (distanceMeters === null || bands.length === 0) return undefined;
  const sorted = [...bands].sort((a, b) => a - b);
  let prev = 0;
  for (const upper of sorted) {
    if (distanceMeters <= upper) {
      return prev === 0 ? `<=${upper}m` : `${prev + 1}-${upper}m`;
    }
    prev = upper;
  }
  return undefined;
}

export function groupPackagesByFlight(
  packages: NormalizedUmrahPackage[],
): FlightGroupedPackages[] {
  const map = new Map<string, FlightGroupedPackages>();
  for (const pkg of packages) {
    const key = `${pkg.departureDate ?? "unknown"}|${pkg.sectorPattern}|${pkg.airlineCanonical}`;
    const existing = map.get(key);
    if (existing) {
      existing.packages.push(pkg);
      existing.packageCount++;
    } else {
      map.set(key, {
        flightKey: key,
        departureDate: pkg.departureDate,
        returnDate: pkg.returnDate,
        sectorPattern: pkg.sectorPattern,
        airline: pkg.airlineCanonical,
        packageCount: 1,
        packages: [pkg],
      });
    }
  }
  return [...map.values()];
}

export function filterAndRankPackages(
  packages: NormalizedUmrahPackage[],
  filters: PackageSearchFilters,
): {
  matches: NormalizedUmrahPackage[];
  nearMisses: NearMissDiagnostic[];
} {
  const targetRooms: CanonicalRoomType[] =
    filters.roomTypes && filters.roomTypes.length > 0
      ? filters.roomTypes
      : ["sharing", "quad", "triple", "double", "quint"];

  const maxBand =
    filters.distanceBandsMeters && filters.distanceBandsMeters.length > 0
      ? Math.max(...filters.distanceBandsMeters)
      : undefined;
  const effectiveMaxMakkahDist = filters.maxMakkahDistanceMeters ?? maxBand;

  const allowedGateways = new Set<string>([
    ...(filters.gateway ? [filters.gateway] : []),
    ...(filters.gateways ?? []),
  ]);
  const allowedAirlines = new Set<string>(
    [
      ...(filters.airline ? [filters.airline] : []),
      ...(filters.airlines ?? []),
    ].map((a) => a.toLowerCase()),
  );

  const matches: NormalizedUmrahPackage[] = [];
  const nearMisses: NearMissDiagnostic[] = [];

  for (const pkg of packages) {
    const failReasons: string[] = [];

    if (allowedGateways.size > 0 && (!pkg.gateway || !allowedGateways.has(pkg.gateway))) {
      failReasons.push(`gateway ${pkg.gateway ?? "unknown"} not in [${[...allowedGateways].join(",")}]`);
    }
    if (filters.landingAirport && pkg.landingAirport !== filters.landingAirport) {
      failReasons.push(`landing ${pkg.landingAirport ?? "unknown"} != ${filters.landingAirport}`);
    }
    if (
      allowedAirlines.size > 0 &&
      !allowedAirlines.has(pkg.airlineCanonical.toLowerCase()) &&
      ![...allowedAirlines].some((a) => pkg.airline.toLowerCase().includes(a))
    ) {
      failReasons.push(`airline ${pkg.airlineCanonical} not in [${[...allowedAirlines].join(",")}]`);
    }
    if (filters.dateFrom && pkg.departureDate && pkg.departureDate < filters.dateFrom) {
      failReasons.push(`departure ${pkg.departureDate} < ${filters.dateFrom}`);
    }
    if (filters.dateTo && pkg.departureDate && pkg.departureDate > filters.dateTo) {
      failReasons.push(`departure ${pkg.departureDate} > ${filters.dateTo}`);
    }
    if (filters.returnDateTo && pkg.returnDate && pkg.returnDate > filters.returnDateTo) {
      failReasons.push(`return ${pkg.returnDate} > ${filters.returnDateTo}`);
    }
    if (filters.departureWeekdays && filters.departureWeekdays.length > 0) {
      const wd = weekdayOfIsoDate(pkg.departureDate);
      if (!wd || !filters.departureWeekdays.includes(wd)) {
        failReasons.push(`weekday ${wd ?? "unknown"} not in [${filters.departureWeekdays.join(",")}]`);
      }
    }
    if (filters.minDays !== undefined && pkg.days < filters.minDays) {
      failReasons.push(`days ${pkg.days} < ${filters.minDays}`);
    }
    if (filters.maxDays !== undefined && pkg.days > filters.maxDays) {
      failReasons.push(`days ${pkg.days} > ${filters.maxDays}`);
    }
    if (filters.minMakkahNights !== undefined && pkg.makkahNights < filters.minMakkahNights) {
      failReasons.push(`makkahNights ${pkg.makkahNights} < ${filters.minMakkahNights}`);
    }
    if (filters.minMadinahNights !== undefined && pkg.madinahNights < filters.minMadinahNights) {
      failReasons.push(`madinahNights ${pkg.madinahNights} < ${filters.minMadinahNights}`);
    }
    if (filters.firstCity && pkg.firstCity !== filters.firstCity) {
      failReasons.push(`firstCity ${pkg.firstCity ?? "unknown"} != ${filters.firstCity}`);
    }
    if (filters.minRooms !== undefined && pkg.availableRooms < filters.minRooms) {
      failReasons.push(`availableRooms ${pkg.availableRooms} < ${filters.minRooms}`);
    }
    if (filters.excludeShuttle && pkg.makkahHotel?.isShuttle) {
      failReasons.push("Makkah hotel uses shuttle");
    }
    if (filters.madinahWalkingOnly && pkg.madinahHotel?.isShuttle) {
      failReasons.push("Madinah hotel uses shuttle");
    }
    if (effectiveMaxMakkahDist !== undefined) {
      const d = pkg.makkahHotel?.distanceMeters ?? null;
      if (d === null || d > effectiveMaxMakkahDist) {
        failReasons.push(`Makkah distance ${d ?? "unknown"}m > ${effectiveMaxMakkahDist}m`);
      }
    }
    if (filters.maxMadinahDistanceMeters !== undefined) {
      const d = pkg.madinahHotel?.distanceMeters ?? null;
      if (d === null || d > filters.maxMadinahDistanceMeters) {
        failReasons.push(`Madinah distance ${d ?? "unknown"}m > ${filters.maxMadinahDistanceMeters}m`);
      }
    }
    if (filters.minHotelStars !== undefined) {
      const minStar = Math.min(
        ...pkg.hotels.map((h) => h.rating).filter((r): r is number => r !== null),
      );
      if (!Number.isFinite(minStar) || minStar < filters.minHotelStars) {
        failReasons.push(`hotel stars < ${filters.minHotelStars}`);
      }
    }
    if (filters.hotelQuery) {
      const q = filters.hotelQuery.toLowerCase();
      if (!pkg.hotels.some((h) => h.name.toLowerCase().includes(q))) {
        failReasons.push(`no hotel matching "${filters.hotelQuery}"`);
      }
    }
    if (filters.makkahHotelQuery) {
      const q = filters.makkahHotelQuery.toLowerCase();
      if (!pkg.makkahHotel?.name.toLowerCase().includes(q)) {
        failReasons.push(`Makkah hotel does not match "${filters.makkahHotelQuery}"`);
      }
    }
    if (filters.madinahHotelQuery) {
      const q = filters.madinahHotelQuery.toLowerCase();
      if (!pkg.madinahHotel?.name.toLowerCase().includes(q)) {
        failReasons.push(`Madinah hotel does not match "${filters.madinahHotelQuery}"`);
      }
    }
    if (filters.makkahRoadQuery) {
      const q = filters.makkahRoadQuery.toLowerCase();
      if (!pkg.makkahHotel?.name.toLowerCase().includes(q)) {
        failReasons.push(`Makkah road does not match "${filters.makkahRoadQuery}"`);
      }
    }
    if (filters.excludeHotelQuery) {
      const q = filters.excludeHotelQuery.toLowerCase();
      if (pkg.hotels.some((h) => h.name.toLowerCase().includes(q))) {
        failReasons.push(`excluded hotel "${filters.excludeHotelQuery}"`);
      }
    }
    if (
      filters.minOutboundBaggageKg !== undefined &&
      (pkg.outboundBaggageKg === null || pkg.outboundBaggageKg < filters.minOutboundBaggageKg)
    ) {
      failReasons.push(`outbound baggage ${pkg.outboundBaggageKg ?? "unknown"}kg < ${filters.minOutboundBaggageKg}kg`);
    }
    if (
      filters.minReturnBaggageKg !== undefined &&
      (pkg.returnBaggageKg === null || pkg.returnBaggageKg < filters.minReturnBaggageKg)
    ) {
      failReasons.push(`return baggage ${pkg.returnBaggageKg ?? "unknown"}kg < ${filters.minReturnBaggageKg}kg`);
    }
    if (filters.departureTimeWindow) {
      const win = classifyTimeWindow(pkg.flights[0]?.depTime);
      if (win !== filters.departureTimeWindow) {
        failReasons.push(`departure time window ${win ?? "unknown"} != ${filters.departureTimeWindow}`);
      }
    }
    if (filters.excludeLateNightReturn) {
      const lastLeg = pkg.flights[pkg.flights.length - 1];
      if (classifyTimeWindow(lastLeg?.arrTime) === "night") {
        failReasons.push(`late-night return arrival (${lastLeg?.arrTime})`);
      }
    }

    const matchedRooms = targetRooms.filter((rt) => {
      const tier = pkg.roomRates[rt];
      if (!tier || tier.retailPkr === null || tier.tfcNetPkr === null) return false;
      if (filters.minBudgetPkr !== undefined && tier.retailPkr < filters.minBudgetPkr) return false;
      if (filters.maxBudgetPkr !== undefined && tier.retailPkr > filters.maxBudgetPkr) return false;
      if (filters.maxNetPkr !== undefined && tier.tfcNetPkr > filters.maxNetPkr) return false;
      if (
        filters.minMarginPkr !== undefined &&
        tier.retailPkr - tier.tfcNetPkr < filters.minMarginPkr
      ) {
        return false;
      }
      return true;
    });

    if (matchedRooms.length === 0) {
      const lowest = lowestAvailableRetail(pkg, targetRooms);
      failReasons.push(
        lowest === null
          ? `requested room types (${targetRooms.join("/")}) are On Request`
          : `lowest ${targetRooms.join("/")} PKR ${lowest.toLocaleString("en-US")} outside budget/margin bounds`,
      );
    }

    if (failReasons.length === 0) {
      const band = filters.distanceBandsMeters
        ? assignDistanceBand(pkg.makkahHotel?.distanceMeters ?? null, filters.distanceBandsMeters)
        : undefined;
      matches.push({
        ...pkg,
        matchedRoomTypes: matchedRooms,
        ...(band ? { distanceBand: band } : {}),
      });
    } else if (failReasons.length <= 2) {
      nearMisses.push({
        packageId: pkg.id,
        packageName: pkg.packageName,
        reasons: failReasons,
        lowestRetailPkr: lowestAvailableRetail(pkg, targetRooms),
        makkahDistanceMeters: pkg.makkahHotel?.distanceMeters ?? null,
      });
    }
  }

  const sortBy = filters.sortBy ?? "price_asc";
  matches.sort((a, b) => {
    if (sortBy === "date_asc") {
      return (a.departureDate ?? "9999").localeCompare(b.departureDate ?? "9999");
    }
    if (sortBy === "distance_asc") {
      const da = a.makkahHotel?.distanceMeters ?? 999_999;
      const db = b.makkahHotel?.distanceMeters ?? 999_999;
      return da - db;
    }
    const pa = lowestAvailableRetail(a, a.matchedRoomTypes ?? targetRooms) ?? 999_999_999;
    const pb = lowestAvailableRetail(b, b.matchedRoomTypes ?? targetRooms) ?? 999_999_999;
    return sortBy === "price_desc" ? pb - pa : pa - pb;
  });

  return { matches, nearMisses: nearMisses.slice(0, 10) };
}
