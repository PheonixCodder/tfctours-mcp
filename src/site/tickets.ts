import { z } from "zod";
import { TFC_BASE_URL } from "../chrome.js";
import {
  normalizeAirlineName,
  normalizeAirportCode,
  normalizeGroupCategory,
} from "../domain/aliases.js";
import { applyAlRamlahMarkup, type MarkupOptions } from "../domain/pricing.js";
import { formatPktTimestamp } from "../platform.js";
import { tfcApiGetJson } from "./api.js";

const CACHE_TTL_MS = 180_000;

const unifiedDetailSchema = z.object({
  flight_no: z.string().optional().default(""),
  dep_date: z.string().nullable().optional(),
  flight_date: z.string().nullable().optional(),
  dept_time: z.string().nullable().optional(),
  origin: z.string().optional().default(""),
  destination: z.string().optional().default(""),
  arv_date: z.string().nullable().optional(),
  arv_time: z.string().nullable().optional(),
  baggage: z.string().nullable().optional(),
  meal: z.string().nullable().optional(),
});

const unifiedGroupSchema = z.object({
  id: z.union([z.number(), z.string()]),
  source: z.string().optional().default("tfc"),
  isOwnGroup: z.boolean().optional().default(false),
  sector: z.string().optional().default(""),
  sectorKey: z.string().optional().default(""),
  type: z.string().optional().default(""),
  available_no_of_pax: z.number().optional().default(0),
  price: z.number().nullable().optional(),
  sale_price: z.number().nullable().optional(),
  childPrice: z.number().nullable().optional(),
  infantPrice: z.number().nullable().optional(),
  baggage: z.string().nullable().optional(),
  meal: z.string().nullable().optional(),
  pnr: z.string().nullable().optional(),
  dept_date: z.string().nullable().optional(),
  arv_date: z.string().nullable().optional(),
  details: z.array(unifiedDetailSchema).optional().default([]),
  airline: z
    .object({
      airline_name: z.string().optional().default(""),
      short_name: z.string().optional().default(""),
    })
    .nullable()
    .optional(),
});

const ownGroupFlightSchema = z.object({
  airline: z.string().optional().default(""),
  flightNo: z.string().optional().default(""),
  depDate: z.string().nullable().optional(),
  depTime: z.string().nullable().optional(),
  arrDate: z.string().nullable().optional(),
  arrTime: z.string().nullable().optional(),
  sectorFrom: z.string().optional().default(""),
  sectorTo: z.string().optional().default(""),
  baggage: z.string().nullable().optional(),
  meal: z.string().nullable().optional(),
});

const ownGroupSchema = z.object({
  _id: z.string(),
  groupBookingId: z.string().optional(),
  sector: z.string().optional().default(""),
  airline: z.string().optional().default(""),
  groupCategory: z.string().optional().default("Umrah Groups"),
  groupType: z.string().optional().default("Umrah Groups"),
  groupName: z.string().optional().default(""),
  totalSeats: z.number().optional().default(0),
  totalSeatsAfterPartial: z.number().optional(),
  flights: z.array(ownGroupFlightSchema).optional().default([]),
  price: z
    .object({
      sellingAdultPriceB2B: z.number().nullable().optional(),
      sellingChildPriceB2B: z.number().nullable().optional(),
      sellingInfantPriceB2B: z.number().nullable().optional(),
      buyingAdultPrice: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
  internalStatus: z.string().optional().default("Public"),
});

const unifiedResponseSchema = z.object({
  success: z.boolean().optional(),
  total: z.number().optional(),
  data: z.array(unifiedGroupSchema).default([]),
});

const ownGroupResponseSchema = z.object({
  success: z.boolean().optional(),
  data: z.array(ownGroupSchema).default([]),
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
  departureDate: string | null;
  returnDate: string | null;
  seatsAvailable: number;
  baggage: string | null;
  outboundBaggageKg: number | null;
  returnBaggageKg: number | null;
  meal: string | null;
  mealIncluded: boolean;
  portalPsfMarginPkr: number;
  adultNetPkr: number | null;
  adultRetailPkr: number | null;
  childNetPkr: number | null;
  childRetailPkr: number | null;
  infantNetPkr: number | null;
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
} | null = null;

function isoDateOnly(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return m?.[1] ?? null;
}

export function parseDirectionalBaggageKg(raw: string | null | undefined): {
  outboundKg: number | null;
  returnKg: number | null;
} {
  if (!raw) return { outboundKg: null, returnKg: null };
  const matches = [...raw.matchAll(/(\d{2})(?:\s*\+\s*\d+)?/g)].map((m) => Number(m[1]));
  if (matches.length === 0) return { outboundKg: null, returnKg: null };
  return {
    outboundKg: matches[0] ?? null,
    returnKg: matches[1] ?? matches[0] ?? null,
  };
}

export function normalizeGroupTicket(
  raw: RawUnifiedGroup,
  portalMarginPkr: number,
  markup: MarkupOptions = {},
): NormalizedGroupTicket {
  const legs = raw.details.map((d) => ({
    flightNo: d.flight_no,
    depDate: isoDateOnly(d.dep_date ?? d.flight_date),
    depTime: d.dept_time ?? null,
    origin: normalizeAirportCode(d.origin),
    destination: normalizeAirportCode(d.destination),
    arrDate: isoDateOnly(d.arv_date),
    arrTime: d.arv_time ?? null,
  }));

  const sectorParts = raw.sector
    .split(/[-/\s]+/)
    .filter(Boolean)
    .map(normalizeAirportCode);
  const origin = legs[0]?.origin ?? sectorParts[0] ?? "";
  const destination = legs[0]?.destination ?? sectorParts[1] ?? "";
  const isRoundTrip = legs.length >= 2 || Boolean(raw.arv_date);

  const airlineRaw = raw.airline?.airline_name || raw.airline?.short_name || "";
  const rawSelling = raw.sale_price ?? raw.price ?? null;
  const pricedAdult = applyAlRamlahMarkup(rawSelling, markup);
  const pricedChild = applyAlRamlahMarkup(raw.childPrice, markup);
  const bag = parseDirectionalBaggageKg(raw.baggage);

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
    airlineCanonical: normalizeAirlineName(airlineRaw),
    departureDate: isoDateOnly(raw.dept_date) ?? legs[0]?.depDate ?? null,
    returnDate:
      isoDateOnly(raw.arv_date) ??
      (legs.length > 1 ? legs[legs.length - 1]?.depDate ?? null : null),
    seatsAvailable: raw.available_no_of_pax,
    baggage: raw.baggage ?? null,
    outboundBaggageKg: bag.outboundKg,
    returnBaggageKg: bag.returnKg,
    meal: raw.meal ?? null,
    mealIncluded: /^yes$/i.test(raw.meal ?? ""),
    portalPsfMarginPkr: portalMarginPkr,
    adultNetPkr: pricedAdult.tfcNetPkr,
    adultRetailPkr: pricedAdult.retailPkr,
    childNetPkr: pricedChild.tfcNetPkr,
    childRetailPkr: pricedChild.retailPkr,
    infantNetPkr: raw.infantPrice && raw.infantPrice > 0 ? Math.round(raw.infantPrice) : null,
    legs,
  };
}

export function normalizeOwnGroupTicket(
  raw: RawOwnGroup,
  portalMarginPkr: number,
  markup: MarkupOptions = {},
): NormalizedGroupTicket {
  const legs = raw.flights.map((f) => ({
    flightNo: f.flightNo,
    depDate: isoDateOnly(f.depDate),
    depTime: f.depTime ?? null,
    origin: normalizeAirportCode(f.sectorFrom),
    destination: normalizeAirportCode(f.sectorTo),
    arrDate: isoDateOnly(f.arrDate),
    arrTime: f.arrTime ?? null,
  }));

  const sectorParts = raw.sector
    .split(/[-/\s]+/)
    .filter(Boolean)
    .map(normalizeAirportCode);
  const origin = legs[0]?.origin ?? sectorParts[0] ?? "";
  const destination = legs[0]?.destination ?? sectorParts[1] ?? "";
  const isRoundTrip = legs.length >= 2;

  const adultSelling = raw.price?.sellingAdultPriceB2B ?? null;
  const childSelling = raw.price?.sellingChildPriceB2B ?? null;
  const infantSelling = raw.price?.sellingInfantPriceB2B ?? null;
  const pricedAdult = applyAlRamlahMarkup(adultSelling, markup);
  const pricedChild = applyAlRamlahMarkup(childSelling, markup);

  const obBag = parseDirectionalBaggageKg(raw.flights[0]?.baggage ?? null).outboundKg;
  const ibBag = parseDirectionalBaggageKg(raw.flights[1]?.baggage ?? raw.flights[0]?.baggage ?? null).outboundKg;
  const bagDisplay = raw.flights.map((f) => f.baggage).filter(Boolean).join(" / ") || null;
  const mealStr = raw.flights[0]?.meal ?? null;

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
    airline: raw.airline,
    airlineCanonical: normalizeAirlineName(raw.airline),
    departureDate: legs[0]?.depDate ?? null,
    returnDate: legs.length > 1 ? legs[legs.length - 1]?.depDate ?? null : null,
    seatsAvailable: raw.totalSeatsAfterPartial ?? raw.totalSeats,
    baggage: bagDisplay,
    outboundBaggageKg: obBag,
    returnBaggageKg: ibBag,
    meal: mealStr,
    mealIncluded: /^yes$/i.test(mealStr ?? ""),
    portalPsfMarginPkr: portalMarginPkr,
    adultNetPkr: pricedAdult.tfcNetPkr,
    adultRetailPkr: pricedAdult.retailPkr,
    childNetPkr: pricedChild.tfcNetPkr,
    childRetailPkr: pricedChild.retailPkr,
    infantNetPkr: infantSelling && infantSelling > 0 ? Math.round(infantSelling) : null,
    legs,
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

  const [unifiedRaw, ownRaw, marginRaw] = await Promise.all([
    tfcApiGetJson<unknown>("/api/sector/getUnifiedGroups"),
    tfcApiGetJson<unknown>("/api/group-ticketing").catch(() => ({ data: [] })),
    tfcApiGetJson<unknown>("/api/sector/getMargin").catch(() => ({ success: false })),
  ]);

  const parsedUnified = unifiedResponseSchema.parse(unifiedRaw);
  const parsedOwn = ownGroupResponseSchema.safeParse(ownRaw);
  const marginParsed = marginResponseSchema.safeParse(marginRaw);
  const portalMarginPkr = marginParsed.success ? (marginParsed.data.data?.value ?? 0) : 0;
  const fetchedAtPkt = formatPktTimestamp();

  cachedGroups = {
    fetchedAt: now,
    fetchedAtPkt,
    unified: parsedUnified.data,
    ownGroups: parsedOwn.success ? parsedOwn.data.data : [],
    portalMarginPkr,
  };

  return {
    ...cachedGroups,
    cacheHit: false,
    cacheAgeSeconds: 0,
  };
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
}

export async function searchGroupTickets(input: SearchGroupTicketsInput) {
  const { unified, ownGroups, portalMarginPkr, fetchedAtPkt, cacheHit, cacheAgeSeconds } =
    await fetchRawGroupTickets(input.refresh ?? false);

  const markup: MarkupOptions = {
    markupPkr: input.markupPkr,
    markupPercent: input.markupPercent,
  };

  const cat = input.category ? normalizeGroupCategory(input.category) : "ALL";
  const orig = input.origin ? normalizeAirportCode(input.origin) : undefined;
  const dest = input.destination ? normalizeAirportCode(input.destination) : undefined;
  const air = input.airline ? normalizeAirlineName(input.airline).toLowerCase() : undefined;

  const all: NormalizedGroupTicket[] = [
    ...ownGroups.map((g) => normalizeOwnGroupTicket(g, portalMarginPkr, markup)),
    ...unified.map((g) => normalizeGroupTicket(g, portalMarginPkr, markup)),
  ];

  const filtered: NormalizedGroupTicket[] = [];
  const nearMisses: TicketNearMiss[] = [];

  for (const t of all) {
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
    ownGroupsIncluded: ownGroups.length,
    unifiedGroupsIncluded: unified.length,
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
  const { unified, ownGroups, portalMarginPkr } = await fetchRawGroupTickets(refresh);
  const all = [
    ...ownGroups.map((g) => normalizeOwnGroupTicket(g, portalMarginPkr, markup)),
    ...unified.map((g) => normalizeGroupTicket(g, portalMarginPkr, markup)),
  ];
  return ticketIds
    .map((id) => {
      const q = id.trim().toLowerCase();
      return all.find((t) => t.id.toLowerCase() === q || t.id.toLowerCase().endsWith(`:${q}`));
    })
    .filter((t): t is NormalizedGroupTicket => Boolean(t));
}
