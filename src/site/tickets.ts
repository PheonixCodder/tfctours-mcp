import { z } from "zod";
import { TFC_BASE_URL } from "../chrome.js";
import {
  KSA_AIRPORTS,
  normalizeAirlineName,
  normalizeAirportCode,
  normalizeGroupCategory,
  parseMealBoolean,
  resolveAirlineIataCode,
} from "../domain/aliases.js";
import {
  applyAlRamlahMarkup,
  computeInfantRetailPkr,
  parseSingleBaggageKg,
  type MarkupOptions,
} from "../domain/pricing.js";
import { logger } from "../logger.js";
import {
  formatPktTimestamp,
  getPktTodayIso,
  isValidIsoCalendarDate,
} from "../platform.js";
import { tfcApiGetJson } from "./api.js";

const CACHE_TTL_MS = 180_000;

const unifiedDetailSchema = z.object({
  flight_no: z.string().nullable().optional().transform((v) => v ?? ""),
  dep_date: z.string().nullable().optional(),
  flight_date: z.string().nullable().optional(),
  dept_time: z.string().nullable().optional(),
  origin: z.string().nullable().optional().transform((v) => v ?? ""),
  destination: z.string().nullable().optional().transform((v) => v ?? ""),
  arv_date: z.string().nullable().optional(),
  arv_time: z.string().nullable().optional(),
  baggage: z.string().nullable().optional(),
  meal: z.string().nullable().optional(),
});

const unifiedGroupSchema = z.object({
  id: z.union([z.number(), z.string()]),
  source: z.string().nullable().optional().transform((v) => v || "tfc"),
  isOwnGroup: z.boolean().nullable().optional().transform((v) => v ?? false),
  internalStatus: z.string().nullable().optional(),
  showSeat: z.boolean().nullable().optional().transform((v) => v ?? true),
  sector: z.string().nullable().optional().transform((v) => v ?? ""),
  sectorKey: z.string().nullable().optional().transform((v) => v ?? ""),
  type: z.string().nullable().optional().transform((v) => v ?? ""),
  available_no_of_pax: z.number().nullable().optional().transform((v) => v ?? 0),
  price: z.number().nullable().optional(),
  sale_price: z.number().nullable().optional(),
  childPrice: z.number().nullable().optional(),
  infantPrice: z.number().nullable().optional(),
  baggage: z.string().nullable().optional(),
  meal: z.string().nullable().optional(),
  pnr: z.string().nullable().optional(),
  dept_date: z.string().nullable().optional(),
  arv_date: z.string().nullable().optional(),
  details: z.array(unifiedDetailSchema).nullable().optional().transform((v) => v ?? []),
  airline: z
    .object({
      airline_name: z.string().nullable().optional().transform((v) => v ?? ""),
      short_name: z.string().nullable().optional().transform((v) => v ?? ""),
    })
    .nullable()
    .optional(),
});

const ownGroupFlightSchema = z.object({
  airline: z.string().nullable().optional().transform((v) => v ?? ""),
  flightNo: z.string().nullable().optional().transform((v) => v ?? ""),
  depDate: z.string().nullable().optional(),
  depTime: z.string().nullable().optional(),
  arrDate: z.string().nullable().optional(),
  arrTime: z.string().nullable().optional(),
  sectorFrom: z.string().nullable().optional().transform((v) => v ?? ""),
  sectorTo: z.string().nullable().optional().transform((v) => v ?? ""),
  baggage: z.string().nullable().optional(),
  meal: z.string().nullable().optional(),
});

const ownGroupSchema = z.object({
  _id: z.string(),
  groupBookingId: z.string().nullable().optional().transform((v) => v ?? undefined),
  sector: z.string().nullable().optional().transform((v) => v ?? ""),
  airline: z.string().nullable().optional().transform((v) => v ?? ""),
  groupCategory: z.string().nullable().optional().transform((v) => v || "Umrah Groups"),
  groupType: z.string().nullable().optional().transform((v) => v || "Umrah Groups"),
  groupName: z.string().nullable().optional().transform((v) => v ?? ""),
  totalSeats: z.number().nullable().optional().transform((v) => v ?? 0),
  totalSeatsAfterPartial: z.number().nullable().optional().transform((v) => v ?? undefined),
  flights: z.array(ownGroupFlightSchema).nullable().optional().transform((v) => v ?? []),
  price: z
    .object({
      sellingAdultPriceB2B: z.number().nullable().optional(),
      sellingChildPriceB2B: z.number().nullable().optional(),
      sellingInfantPriceB2B: z.number().nullable().optional(),
      buyingAdultPrice: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
  internalStatus: z.string().nullable().optional().transform((v) => v || "Public"),
  showSeat: z.boolean().nullable().optional().transform((v) => v ?? true),
});

const unifiedEnvelopeSchema = z.object({
  success: z.boolean().optional(),
  total: z.number().optional(),
  data: z.array(z.unknown()),
});

const ownGroupEnvelopeSchema = z.object({
  success: z.boolean().optional(),
  data: z.array(z.unknown()),
});

const marginResponseSchema = z.object({
  success: z.boolean().optional(),
  data: z
    .object({
      value: z.number().optional().default(0),
      type: z.string().optional().default("amount"),
    })
    .nullable()
    .optional(),
});

export interface PortalMarginConfig {
  value: number;
  type: "amount" | "percentage";
}

export interface NormalizedGroupTicket {
  id: string;
  source: string;
  isOwnGroup: boolean;
  category: string;
  rawType: string;
  sector: string;
  origin: string;
  destination: string;
  isRoundTrip: boolean;
  airline: string;
  airlineCanonical: string;
  airlineShortName: string | null;
  departureDate: string | null;
  returnDate: string | null;
  seatsAvailable: number;
  baggage: string | null;
  outboundBaggageKg: number | null;
  returnBaggageKg: number | null;
  meal: string | null;
  mealIncluded: boolean | null;
  portalPsfMarginPkr: number;
  adultNetPkr: number | null;
  adultRetailPkr: number | null;
  childNetPkr: number | null;
  childRetailPkr: number | null;
  infantNetPkr: number | null;
  infantRetailPkr?: number | null;
  legs: {
    flightNo: string;
    depDate: string | null;
    depTime: string | null;
    origin: string;
    destination: string;
    arrDate: string | null;
    arrTime: string | null;
  }[];
}

export interface TicketNearMiss {
  ticketId: string;
  sector: string;
  airline: string;
  departureDate: string | null;
  adultRetailPkr: number | null;
  reasons: string[];
}

export type RawUnifiedGroup = z.infer<typeof unifiedGroupSchema>;
export type RawOwnGroup = z.infer<typeof ownGroupSchema>;

let cachedGroups: {
  fetchedAt: number;
  fetchedAtPkt: string;
  unified: RawUnifiedGroup[];
  ownGroups: RawOwnGroup[];
  portalMarginPkr: number;
  portalMargin: PortalMarginConfig;
} | null = null;

let cachedOwnGroupsOnly: {
  fetchedAt: number;
  items: RawOwnGroup[];
} | null = null;

export function clearGroupTicketsCache(): void {
  cachedGroups = null;
  cachedOwnGroupsOnly = null;
}

function normalizePortalMarginConfig(
  margin: number | { value: number; type: string },
): PortalMarginConfig {
  if (typeof margin === "number") {
    return {
      value: Number.isFinite(margin) && margin > 0 ? margin : 0,
      type: "amount",
    };
  }
  return {
    value: Number.isFinite(margin.value) && margin.value > 0 ? margin.value : 0,
    type: /^percent/i.test(margin.type.trim()) ? "percentage" : "amount",
  };
}

function applyPortalMargin(
  sellingPkr: number | null | undefined,
  margin: PortalMarginConfig,
): number | null {
  if (
    sellingPkr === null ||
    sellingPkr === undefined ||
    !Number.isFinite(sellingPkr) ||
    sellingPkr <= 0
  ) {
    return null;
  }
  if (margin.value <= 0) return Math.round(sellingPkr);
  if (margin.type === "percentage") {
    return Math.round(sellingPkr * (1 + margin.value / 100));
  }
  return Math.round(sellingPkr + margin.value);
}

function isoDateOnly(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  const iso = m?.[1] ?? null;
  return iso && isValidIsoCalendarDate(iso) ? iso : null;
}

export function isPublicStandaloneTicket(raw: {
  internalStatus?: string | null;
  showSeat?: boolean;
}): boolean {
  const status = (raw.internalStatus ?? "Public").trim().toLowerCase();
  return status === "public" && raw.showSeat !== false;
}

export function parseDirectionalBaggageKg(raw: string | null | undefined): {
  outboundKg: number | null;
  returnKg: number | null;
} {
  if (!raw) return { outboundKg: null, returnKg: null };
  const trimmed = raw.trim();
  if (!trimmed || /^\d$/.test(trimmed)) {
    return { outboundKg: null, returnKg: null };
  }

  const slashParts = trimmed
    .split(/\s*\/\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const rawSegments =
    slashParts.length > 1
      ? slashParts
      : [
          ...trimmed.matchAll(
            /(?:\d+\s*PC\s*[x×*]\s*\d+|\d+(?:\s*\+\s*\d+)+|\d{2,}\s*(?:kg)?)/gi,
          ),
        ].map((m) => m[0].trim());

  const weights = rawSegments
    .map((seg) => parseSingleBaggageKg(seg))
    .filter((w): w is number => w !== null && w > 0);
  if (weights.length === 0) return { outboundKg: null, returnKg: null };
  return {
    outboundKg: weights[0] ?? null,
    returnKg: weights[1] ?? weights[0] ?? null,
  };
}

function resolveTicketRouteAndReturn(
  legs: NormalizedGroupTicket["legs"],
  rawSector: string,
  rawType: string,
  rawDeptDate: string | null | undefined,
  rawArvDate: string | null | undefined,
): {
  origin: string;
  destination: string;
  isRoundTrip: boolean;
  returnDate: string | null;
} {
  const sectorParts = rawSector
    .replace(/\(.*?\)/g, "")
    .split(/[-/\s]+/)
    .filter(Boolean)
    .map(normalizeAirportCode);

  const origin = legs[0]?.origin || sectorParts[0] || "";
  const lastLeg = legs[legs.length - 1];
  const isOneWayType = /one[\s-]?way/i.test(rawType);

  let isRoundTrip = false;
  if (!isOneWayType) {
    if (legs.length >= 2 && lastLeg?.destination && lastLeg.destination === origin) {
      isRoundTrip = true;
    } else if (
      legs.length <= 1 &&
      sectorParts.length >= 3 &&
      sectorParts[sectorParts.length - 1] === origin
    ) {
      isRoundTrip = true;
    } else if (/umrah|round/i.test(rawType) && (legs.length >= 2 || Boolean(rawArvDate))) {
      isRoundTrip = true;
    }
  }

  let destination = "";
  if (!isRoundTrip) {
    destination =
      lastLeg?.destination ||
      sectorParts[sectorParts.length - 1] ||
      legs[0]?.destination ||
      "";
  } else if (legs.length >= 4) {
    const ksaLeg = legs.find((l) => KSA_AIRPORTS.has(l.destination));
    const turnaroundLeg = legs[Math.floor(legs.length / 2) - 1];
    destination =
      ksaLeg?.destination ||
      turnaroundLeg?.destination ||
      sectorParts.find((c) => c !== origin && KSA_AIRPORTS.has(c)) ||
      sectorParts[Math.floor(sectorParts.length / 2)] ||
      legs[0]?.destination ||
      "";
  } else {
    const sectorKsa = sectorParts.find(
      (c, idx) => idx > 0 && idx < sectorParts.length - 1 && KSA_AIRPORTS.has(c),
    );
    destination =
      (legs.length >= 2 ? legs[0]?.destination : undefined) ||
      sectorKsa ||
      sectorParts[1] ||
      sectorParts[sectorParts.length - 1] ||
      "";
  }

  const outboundDate = isoDateOnly(rawDeptDate) ?? legs[0]?.depDate ?? null;
  let returnDate = isRoundTrip
    ? (isoDateOnly(rawArvDate) ?? (legs.length > 1 ? (lastLeg?.depDate ?? null) : null))
    : null;

  if (isRoundTrip) {
    const validReturn =
      returnDate !== null &&
      isValidIsoCalendarDate(returnDate) &&
      (outboundDate === null || returnDate >= outboundDate);
    if (!validReturn) {
      if (returnDate === null && legs.length <= 1) {
        logger.warn("Downgrading single-leg TFC ticket with round-trip label and missing returnDate", {
          sector: rawSector,
          rawType,
          outboundDate,
          returnDate,
        });
        isRoundTrip = false;
        returnDate = null;
      } else {
        logger.warn("Preserving invalid round-trip TFC ticket returnDate so v2 sync drops corrupt fare", {
          sector: rawSector,
          rawType,
          outboundDate,
          returnDate,
        });
      }
    }
  }

  return { origin, destination, isRoundTrip, returnDate };
}

export function normalizeGroupTicket(
  raw: RawUnifiedGroup,
  portalMargin: number | { value: number; type: string },
  markup: MarkupOptions = {},
): NormalizedGroupTicket {
  const marginCfg = normalizePortalMarginConfig(portalMargin);
  const legs = raw.details.map((d) => ({
    flightNo: d.flight_no,
    depDate: isoDateOnly(d.dep_date ?? d.flight_date),
    depTime: d.dept_time ?? null,
    origin: normalizeAirportCode(d.origin),
    destination: normalizeAirportCode(d.destination),
    arrDate: isoDateOnly(d.arv_date),
    arrTime: d.arv_time ?? null,
  }));

  const { origin, destination, isRoundTrip, returnDate } =
    resolveTicketRouteAndReturn(
      legs,
      raw.sector,
      raw.type,
      raw.dept_date,
      raw.arv_date,
    );

  const airlineShortName = raw.airline?.short_name?.trim() || null;
  const rawAirlineField = raw.airline?.airline_name?.trim() || airlineShortName || "";
  const resolvedIata = resolveAirlineIataCode(
    rawAirlineField || null,
    legs[0]?.flightNo ?? legs[1]?.flightNo ?? null,
    airlineShortName,
  );
  const normalizedNamedAirline = rawAirlineField
    ? normalizeAirlineName(rawAirlineField)
    : "";
  const airlineCanonical =
    (normalizedNamedAirline && normalizedNamedAirline.toLowerCase() !== "unknown"
      ? normalizedNamedAirline
      : "") || (resolvedIata ? normalizeAirlineName(resolvedIata) : "");
  const airlineRaw = rawAirlineField || airlineCanonical;

  // Apply TFC B2B platform margin (/api/sector/getMargin) to non-own unified fares (E-104).
  const rawBaseSelling = raw.sale_price ?? raw.price ?? null;
  const adultSelling = raw.isOwnGroup
    ? rawBaseSelling
    : applyPortalMargin(rawBaseSelling, marginCfg);
  const childSelling = raw.isOwnGroup
    ? raw.childPrice
    : applyPortalMargin(raw.childPrice, marginCfg);

  const pricedAdult = applyAlRamlahMarkup(adultSelling, markup);
  const pricedChild = applyAlRamlahMarkup(childSelling, markup);
  const infantNetPkr =
    raw.infantPrice && raw.infantPrice > 0 ? Math.round(raw.infantPrice) : null;

  // E-109: Fall back to raw.details[].baggage and raw.details[].meal when top-level is missing or corrupt single digit ("1").
  const topBag = raw.baggage?.trim() ?? "";
  const topBagValid = Boolean(topBag) && !/^\d$/.test(topBag);
  const detailBags = raw.details
    .map((d) => d.baggage?.trim() ?? "")
    .filter((b) => Boolean(b) && !/^\d$/.test(b));

  const bagDisplay = topBagValid
    ? topBag
    : detailBags.length > 0
      ? [...new Set(detailBags)].join(" / ")
      : null;
  const parsedDirBag = parseDirectionalBaggageKg(bagDisplay);
  const outboundKg =
    topBagValid
      ? parsedDirBag.outboundKg
      : (parseSingleBaggageKg(detailBags[0]) ?? parsedDirBag.outboundKg);
  const returnDetailBag =
    raw.details.length >= 2
      ? (raw.details[raw.details.length - 1]?.baggage?.trim() ?? "")
      : detailBags[0];
  const returnKg = !isRoundTrip
    ? null
    : topBagValid
      ? parsedDirBag.returnKg
      : (parseSingleBaggageKg(returnDetailBag) ??
        parsedDirBag.returnKg ??
        outboundKg);

  const detailMeals = raw.details
    .map((d) => d.meal?.trim() ?? "")
    .filter(Boolean);
  const topMealTrimmed = raw.meal?.trim() || "";
  const topMealParsed = parseMealBoolean(topMealTrimmed);
  const detailMealsParsed = detailMeals.map((m) => ({
    raw: m,
    parsed: parseMealBoolean(m),
  }));
  const mealStr =
    topMealTrimmed ||
    detailMealsParsed.find((d) => d.parsed === true)?.raw ||
    detailMealsParsed.find((d) => d.parsed === false)?.raw ||
    detailMeals[0] ||
    null;
  const mealIncluded: boolean | null =
    topMealParsed !== null
      ? topMealParsed
      : detailMealsParsed.some((d) => d.parsed === true)
        ? true
        : detailMealsParsed.some((d) => d.parsed === false)
          ? false
          : null;

  return {
    id: `${raw.source}:${String(raw.id)}`,
    source: raw.source,
    isOwnGroup: raw.isOwnGroup,
    category: normalizeGroupCategory(raw.type),
    rawType: raw.type,
    sector: raw.sector,
    origin,
    destination,
    isRoundTrip,
    airline: airlineRaw,
    airlineCanonical,
    airlineShortName,
    departureDate: isoDateOnly(raw.dept_date) ?? legs[0]?.depDate ?? null,
    returnDate,
    seatsAvailable: Math.max(0, Math.round(raw.available_no_of_pax)),
    baggage: bagDisplay,
    outboundBaggageKg: outboundKg,
    returnBaggageKg: isRoundTrip ? returnKg : null,
    meal: mealStr,
    mealIncluded,
    portalPsfMarginPkr: marginCfg.value,
    adultNetPkr: pricedAdult.tfcNetPkr,
    adultRetailPkr: pricedAdult.retailPkr,
    childNetPkr: pricedChild.tfcNetPkr,
    childRetailPkr: pricedChild.retailPkr,
    infantNetPkr,
    infantRetailPkr: computeInfantRetailPkr(infantNetPkr, markup),
    legs,
  };
}

export function normalizeOwnGroupTicket(
  raw: RawOwnGroup,
  portalMargin: number | { value: number; type: string },
  markup: MarkupOptions = {},
): NormalizedGroupTicket {
  const marginCfg = normalizePortalMarginConfig(portalMargin);
  const legs = raw.flights.map((f) => ({
    flightNo: f.flightNo,
    depDate: isoDateOnly(f.depDate),
    depTime: f.depTime ?? null,
    origin: normalizeAirportCode(f.sectorFrom),
    destination: normalizeAirportCode(f.sectorTo),
    arrDate: isoDateOnly(f.arrDate),
    arrTime: f.arrTime ?? null,
  }));

  const { origin, destination, isRoundTrip, returnDate } =
    resolveTicketRouteAndReturn(
      legs,
      raw.sector,
      raw.groupType || raw.groupCategory,
      legs[0]?.depDate ?? null,
      null,
    );

  const adultSelling = raw.price?.sellingAdultPriceB2B ?? null;
  const childSelling = raw.price?.sellingChildPriceB2B ?? null;
  const infantSelling = raw.price?.sellingInfantPriceB2B ?? null;
  const pricedAdult = applyAlRamlahMarkup(adultSelling, markup);
  const pricedChild = applyAlRamlahMarkup(childSelling, markup);
  const infantNetPkr =
    infantSelling && infantSelling > 0 ? Math.round(infantSelling) : null;

  const obBag = parseDirectionalBaggageKg(raw.flights[0]?.baggage ?? null).outboundKg;
  const ibBag = isRoundTrip
    ? parseDirectionalBaggageKg(
        raw.flights[raw.flights.length - 1]?.baggage ?? raw.flights[0]?.baggage ?? null,
      ).outboundKg
    : null;
  const bagDisplay = raw.flights.map((f) => f.baggage).filter(Boolean).join(" / ") || null;
  const ownDetailMeals = raw.flights
    .map((f) => f.meal?.trim() ?? "")
    .filter(Boolean);
  const ownDetailParsed = ownDetailMeals.map((m) => ({
    raw: m,
    parsed: parseMealBoolean(m),
  }));
  const mealStr =
    raw.flights[0]?.meal?.trim() ||
    ownDetailParsed.find((d) => d.parsed === true)?.raw ||
    ownDetailParsed.find((d) => d.parsed === false)?.raw ||
    ownDetailMeals[0] ||
    null;
  const ownMealIncluded: boolean | null =
    parseMealBoolean(mealStr) ??
    (ownDetailParsed.some((d) => d.parsed === true)
      ? true
      : ownDetailParsed.some((d) => d.parsed === false)
        ? false
        : null);

  const rawOwnAirline =
    raw.airline.trim() || raw.flights[0]?.airline.trim() || "";
  const ownResolvedIata = resolveAirlineIataCode(
    rawOwnAirline || null,
    legs[0]?.flightNo ?? legs[1]?.flightNo ?? null,
    null,
  );
  const ownNormalizedAirline = rawOwnAirline
    ? normalizeAirlineName(rawOwnAirline)
    : "";
  const ownAirlineCanonical =
    (ownNormalizedAirline && ownNormalizedAirline.toLowerCase() !== "unknown"
      ? ownNormalizedAirline
      : "") || (ownResolvedIata ? normalizeAirlineName(ownResolvedIata) : "");

  return {
    id: `tfc-own:${raw._id}`,
    source: "tfc-own",
    isOwnGroup: true,
    category: normalizeGroupCategory(raw.groupCategory || raw.groupType),
    rawType: raw.groupType || raw.groupCategory,
    sector: raw.sector,
    origin,
    destination,
    isRoundTrip,
    airline: rawOwnAirline || ownAirlineCanonical,
    airlineCanonical: ownAirlineCanonical,
    airlineShortName: null,
    departureDate: legs[0]?.depDate ?? null,
    returnDate,
    seatsAvailable: Math.max(0, Math.round(raw.totalSeatsAfterPartial ?? raw.totalSeats)),
    baggage: bagDisplay,
    outboundBaggageKg: obBag,
    returnBaggageKg: ibBag,
    meal: mealStr,
    mealIncluded: ownMealIncluded,
    portalPsfMarginPkr: marginCfg.value,
    adultNetPkr: pricedAdult.tfcNetPkr,
    adultRetailPkr: pricedAdult.retailPkr,
    childNetPkr: pricedChild.tfcNetPkr,
    childRetailPkr: pricedChild.retailPkr,
    infantNetPkr,
    infantRetailPkr: computeInfantRetailPkr(infantNetPkr, markup),
    legs,
  };
}

function coalesceUnifiedSiblingMetadata(
  winner: RawUnifiedGroup,
  loser: RawUnifiedGroup,
): RawUnifiedGroup {
  const topBag = winner.baggage?.trim() ?? "";
  const loserBag = loser.baggage?.trim() ?? "";
  const mergedDetails = winner.details.map((d, idx) => {
    const siblingDetail = loser.details[idx];
    return {
      ...d,
      baggage:
        d.baggage && !/^\d$/.test(d.baggage.trim())
          ? d.baggage
          : (siblingDetail?.baggage ?? d.baggage),
      meal: d.meal || siblingDetail?.meal || d.meal,
    };
  });
  return {
    ...winner,
    sale_price: winner.sale_price ?? loser.sale_price,
    childPrice:
      winner.childPrice && winner.childPrice > 0 ? winner.childPrice : loser.childPrice,
    infantPrice:
      winner.infantPrice && winner.infantPrice > 0 ? winner.infantPrice : loser.infantPrice,
    baggage:
      topBag && !/^\d$/.test(topBag)
        ? winner.baggage
        : loserBag && !/^\d$/.test(loserBag)
          ? loser.baggage
          : winner.baggage,
    meal: winner.meal?.trim() || loser.meal?.trim() || winner.meal,
    details: mergedDetails,
  };
}

function scoreUnifiedTicketMetadata(raw: RawUnifiedGroup): number {
  let score = 0;
  if (raw.baggage && !/^\d$/.test(raw.baggage.trim())) score += 2;
  if (raw.meal?.trim()) score += 2;
  if (raw.details.some((d) => d.baggage && !/^\d$/.test(d.baggage.trim()))) score += 1;
  if (raw.details.some((d) => Boolean(d.meal?.trim()))) score += 1;
  if (raw.sale_price && raw.sale_price > 0) score += 1;
  return score;
}

export function resolvePublicGroupTickets(
  unified: RawUnifiedGroup[],
  ownGroups: RawOwnGroup[],
): {
  publicOwnGroups: RawOwnGroup[];
  dedupedUnifiedGroups: RawUnifiedGroup[];
} {
  const publicOwnGroups = ownGroups.filter(isPublicStandaloneTicket);
  const ownIdSet = new Set<string>();
  for (const own of ownGroups) {
    ownIdSet.add(own._id.trim().toLowerCase());
    if (own.groupBookingId) {
      ownIdSet.add(own.groupBookingId.trim().toLowerCase());
    }
  }

  const publicUnified = unified.filter((u) => {
    if (!isPublicStandaloneTicket(u)) return false;
    if (u.isOwnGroup) return false;
    if (ownIdSet.has(String(u.id).trim().toLowerCase())) return false;
    return true;
  });

  const dedupMap = new Map<string, RawUnifiedGroup>();
  const nonKeyed: RawUnifiedGroup[] = [];

  for (const row of publicUnified) {
    const pnr = (row.pnr ?? "").trim().toUpperCase();
    const depDate = isoDateOnly(row.dept_date) ?? "";
    const sector = row.sector.trim().toUpperCase().replace(/\s+/g, " ");
    const price = Math.round(row.sale_price ?? row.price ?? 0);
    if (!pnr || !depDate || !sector || price <= 0) {
      nonKeyed.push(row);
      continue;
    }

    const dedupKey = `${pnr}|${depDate}|${sector}|${price}`;
    const existing = dedupMap.get(dedupKey);
    if (!existing) {
      dedupMap.set(dedupKey, row);
      continue;
    }

    const seatDiff = row.available_no_of_pax - existing.available_no_of_pax;
    const chooseIncoming =
      seatDiff > 0 ||
      (seatDiff === 0 &&
        scoreUnifiedTicketMetadata(row) > scoreUnifiedTicketMetadata(existing));

    dedupMap.set(
      dedupKey,
      chooseIncoming
        ? coalesceUnifiedSiblingMetadata(row, existing)
        : coalesceUnifiedSiblingMetadata(existing, row),
    );
  }

  return {
    publicOwnGroups,
    dedupedUnifiedGroups: [...dedupMap.values(), ...nonKeyed],
  };
}

export async function fetchRawGroupTickets(refresh = false) {
  const now = Date.now();
  if (!refresh && cachedGroups && now - cachedGroups.fetchedAt < CACHE_TTL_MS) {
    return {
      ...cachedGroups,
      cacheHit: true,
      cacheAgeSeconds: Math.round((now - cachedGroups.fetchedAt) / 1000),
    };
  }

  const unifiedRaw = await tfcApiGetJson<unknown>("/api/sector/getUnifiedGroups");
  const reuseCachedOwnGroups =
    !refresh &&
    cachedOwnGroupsOnly !== null &&
    Date.now() - cachedOwnGroupsOnly.fetchedAt < CACHE_TTL_MS;
  const ownGroups: RawOwnGroup[] = [];
  if (reuseCachedOwnGroups && cachedOwnGroupsOnly) {
    ownGroups.push(...cachedOwnGroupsOnly.items);
  } else {
    const ownRaw = await tfcApiGetJson<unknown>("/api/group-ticketing");
    const ownEnv = ownGroupEnvelopeSchema.parse(ownRaw);
    for (let idx = 0; idx < ownEnv.data.length; idx++) {
      const parsed = ownGroupSchema.safeParse(ownEnv.data[idx]);
      if (parsed.success) {
        ownGroups.push(parsed.data);
      } else {
        logger.warn("Skipped malformed own-group TFC ticket row", {
          index: idx,
          issues: parsed.error.issues.slice(0, 3).map((i) => i.message),
        });
      }
    }
  }
  const marginRaw = await tfcApiGetJson<unknown>("/api/sector/getMargin");

  const unifiedEnv = unifiedEnvelopeSchema.parse(unifiedRaw);
  const marginParsed = marginResponseSchema.parse(marginRaw);

  const unified: RawUnifiedGroup[] = [];
  for (let idx = 0; idx < unifiedEnv.data.length; idx++) {
    const parsed = unifiedGroupSchema.safeParse(unifiedEnv.data[idx]);
    if (parsed.success) {
      unified.push(parsed.data);
    } else {
      logger.warn("Skipped malformed unified TFC ticket row", {
        index: idx,
        issues: parsed.error.issues.slice(0, 3).map((i) => i.message),
      });
    }
  }

  const portalMargin: PortalMarginConfig = {
    value: marginParsed.data?.value ?? 0,
    type: /^percent/i.test(marginParsed.data?.type?.trim() ?? "")
      ? "percentage"
      : "amount",
  };
  const portalMarginPkr = portalMargin.value;
  const fetchedAtPkt = formatPktTimestamp();
  const prevOwnFetchedAt =
    reuseCachedOwnGroups && cachedOwnGroupsOnly
      ? cachedOwnGroupsOnly.fetchedAt
      : null;

  cachedGroups = {
    fetchedAt: Date.now(),
    fetchedAtPkt,
    unified,
    ownGroups,
    portalMarginPkr,
    portalMargin,
  };
  cachedOwnGroupsOnly = {
    fetchedAt: prevOwnFetchedAt ?? cachedGroups.fetchedAt,
    items: ownGroups,
  };

  return {
    ...cachedGroups,
    cacheHit: false,
    cacheAgeSeconds: 0,
  };
}

export async function fetchRawOwnGroupTickets(
  refresh = false,
): Promise<RawOwnGroup[]> {
  const now = Date.now();
  if (!refresh && cachedGroups && now - cachedGroups.fetchedAt < CACHE_TTL_MS) {
    return cachedGroups.ownGroups;
  }
  if (!refresh && cachedOwnGroupsOnly && now - cachedOwnGroupsOnly.fetchedAt < CACHE_TTL_MS) {
    return cachedOwnGroupsOnly.items;
  }

  const ownRaw = await tfcApiGetJson<unknown>("/api/group-ticketing");
  const ownEnv = ownGroupEnvelopeSchema.parse(ownRaw);
  const ownGroups: RawOwnGroup[] = [];
  for (let idx = 0; idx < ownEnv.data.length; idx++) {
    const parsed = ownGroupSchema.safeParse(ownEnv.data[idx]);
    if (parsed.success) {
      ownGroups.push(parsed.data);
    } else {
      logger.warn("Skipped malformed own-group TFC ticket row", {
        index: idx,
        issues: parsed.error.issues.slice(0, 3).map((i) => i.message),
      });
    }
  }
  cachedOwnGroupsOnly = { fetchedAt: Date.now(), items: ownGroups };
  return ownGroups;
}

export interface SearchGroupTicketsInput {
  category?: string;
  origin?: string;
  destination?: string;
  airline?: string;
  dateFrom?: string;
  dateTo?: string;
  returnDateTo?: string;
  minSeats?: number;
  minBaggageKg?: number;
  mealIncluded?: boolean;
  ownGroupsOnly?: boolean;
  maxPricePkr?: number;
  roundTripOnly?: boolean;
  markupPkr?: number;
  markupPercent?: number;
  limit?: number;
  refresh?: boolean;
  todayPkt?: string;
}

export async function searchGroupTickets(input: SearchGroupTicketsInput) {
  const {
    unified,
    ownGroups,
    portalMargin,
    portalMarginPkr,
    fetchedAtPkt,
    cacheHit,
    cacheAgeSeconds,
  } = await fetchRawGroupTickets(input.refresh ?? false);

  const markup: MarkupOptions = {
    markupPkr: input.markupPkr,
    markupPercent: input.markupPercent,
  };

  const cat = input.category ? normalizeGroupCategory(input.category) : "ALL";
  const orig = input.origin ? normalizeAirportCode(input.origin) : undefined;
  const dest = input.destination ? normalizeAirportCode(input.destination) : undefined;
  const air = input.airline ? normalizeAirlineName(input.airline).toLowerCase() : undefined;

  const { publicOwnGroups, dedupedUnifiedGroups } = resolvePublicGroupTickets(
    unified,
    ownGroups,
  );

  const all: NormalizedGroupTicket[] = [
    ...publicOwnGroups.map((g) => normalizeOwnGroupTicket(g, portalMargin, markup)),
    ...dedupedUnifiedGroups.map((g) => normalizeGroupTicket(g, portalMargin, markup)),
  ];

  const effectiveTodayPkt = input.todayPkt ?? getPktTodayIso();
  const filtered: NormalizedGroupTicket[] = [];
  const nearMisses: TicketNearMiss[] = [];

  for (const t of all) {
    // MCP-12: Never surface expired or corrupt inverted round-trip tickets in search
    if (t.departureDate && t.departureDate < effectiveTodayPkt) {
      continue;
    }
    if (t.returnDate && t.departureDate && t.returnDate < t.departureDate) {
      continue;
    }
    if (
      t.isRoundTrip &&
      (!t.returnDate || !isValidIsoCalendarDate(t.returnDate))
    ) {
      continue;
    }
    const reasons: string[] = [];
    if (cat !== "ALL" && t.category !== cat) reasons.push(`category ${t.category} != ${cat}`);
    if (input.ownGroupsOnly && !t.isOwnGroup) reasons.push("not TFC own group block");
    if (orig && t.origin !== orig) reasons.push(`origin ${t.origin} != ${orig}`);
    if (dest && t.destination !== dest) reasons.push(`destination ${t.destination} != ${dest}`);
    if (
      air &&
      t.airlineCanonical.toLowerCase() !== air &&
      !t.airline.toLowerCase().includes(air)
    ) {
      reasons.push(`airline ${t.airlineCanonical} != ${input.airline}`);
    }
    if (input.dateFrom && t.departureDate && t.departureDate < input.dateFrom) {
      reasons.push(`departure ${t.departureDate} < ${input.dateFrom}`);
    }
    if (input.dateTo && t.departureDate && t.departureDate > input.dateTo) {
      reasons.push(`departure ${t.departureDate} > ${input.dateTo}`);
    }
    if (input.returnDateTo && t.returnDate && t.returnDate > input.returnDateTo) {
      reasons.push(`return ${t.returnDate} > ${input.returnDateTo}`);
    }
    if (input.minSeats !== undefined && t.seatsAvailable < input.minSeats) {
      reasons.push(`seats ${t.seatsAvailable} < ${input.minSeats}`);
    }
    if (
      input.minBaggageKg !== undefined &&
      (t.outboundBaggageKg === null || t.outboundBaggageKg < input.minBaggageKg)
    ) {
      reasons.push(`baggage ${t.outboundBaggageKg ?? "unknown"}kg < ${input.minBaggageKg}kg`);
    }
    if (input.mealIncluded && !t.mealIncluded) {
      reasons.push("meal not included");
    }
    if (input.roundTripOnly && !t.isRoundTrip) {
      reasons.push("one-way only");
    }
    if (
      input.maxPricePkr !== undefined &&
      (t.adultRetailPkr === null || t.adultRetailPkr > input.maxPricePkr)
    ) {
      reasons.push(`price ${t.adultRetailPkr ?? "On Request"} > ${input.maxPricePkr}`);
    }

    if (reasons.length === 0) {
      filtered.push(t);
    } else if (reasons.length <= 2) {
      nearMisses.push({
        ticketId: t.id,
        sector: t.sector,
        airline: t.airlineCanonical,
        departureDate: t.departureDate,
        adultRetailPkr: t.adultRetailPkr,
        reasons,
      });
    }
  }

  filtered.sort((a, b) => (a.adultRetailPkr ?? 999_999_999) - (b.adultRetailPkr ?? 999_999_999));

  const limit = input.limit === 0 ? filtered.length : (input.limit ?? 30);

  return {
    sourceUrl: `${TFC_BASE_URL}/dashboard/groups`,
    fetchedAtPkt,
    cacheHit,
    cacheAgeSeconds,
    portalPsfMarginPkr: portalMarginPkr,
    ownGroupsIncluded: publicOwnGroups.length,
    unifiedGroupsIncluded: dedupedUnifiedGroups.length,
    totalScanned: all.length,
    totalMatched: filtered.length,
    results: filtered.slice(0, limit),
    nearMisses: nearMisses.slice(0, 10),
  };
}

export async function getGroupTicketsByIds(
  ticketIds: string[],
  markup: MarkupOptions = {},
  refresh = false,
): Promise<NormalizedGroupTicket[]> {
  const { unified, ownGroups, portalMargin } = await fetchRawGroupTickets(refresh);
  const { publicOwnGroups, dedupedUnifiedGroups } = resolvePublicGroupTickets(
    unified,
    ownGroups,
  );
  const all = [
    ...publicOwnGroups.map((g) => normalizeOwnGroupTicket(g, portalMargin, markup)),
    ...dedupedUnifiedGroups.map((g) => normalizeGroupTicket(g, portalMargin, markup)),
  ];
  const byExactId = new Map<string, NormalizedGroupTicket>();
  const bySuffixId = new Map<string, NormalizedGroupTicket>();
  for (const ticket of all) {
    const lower = ticket.id.toLowerCase();
    if (!byExactId.has(lower)) byExactId.set(lower, ticket);
    let idx = lower.indexOf(":");
    while (idx >= 0) {
      const suffix = lower.slice(idx + 1);
      if (suffix && !bySuffixId.has(suffix)) bySuffixId.set(suffix, ticket);
      idx = lower.indexOf(":", idx + 1);
    }
  }
  return ticketIds
    .map((id) => {
      const q = id.trim().toLowerCase();
      return byExactId.get(q) ?? bySuffixId.get(q);
    })
    .filter((t): t is NormalizedGroupTicket => Boolean(t));
}
