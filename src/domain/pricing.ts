import { logger } from "../logger.js";
import type { CanonicalRoomType } from "./aliases.js";

export const DEFAULT_INFANT_RETAIL_MARKUP_PKR = 2_500;

export interface MarkupOptions {
  markupPkr?: number;
  markupPercent?: number;
}

export interface FamilyParty {
  adults: number;
  childrenWithBed: number;
  childrenWithoutBed: number;
  infants: number;
}

export interface RoomAllocationItem {
  roomType: CanonicalRoomType;
  persons: number;
}

export interface PricedTier {
  tfcNetPkr: number | null;
  retailPkr: number | null;
  onRequest: boolean;
}

export interface FamilyPricingBreakdown {
  roomType: CanonicalRoomType;
  billableSeats: number;
  adultUnitNetPkr: number | null;
  adultUnitRetailPkr: number | null;
  childWithoutBedUnitNetPkr: number | null;
  infantUnitNetPkr: number | null;
  totalNetPkr: number | null;
  totalRetailPkr: number | null;
  confirmedBaseNetPkr: number | null;
  confirmedBaseTotalPkr: number | null;
  allComponentsConfirmed: boolean;
  hasOnRequestComponents: boolean;
  onRequestNotes: string[];
}

export interface MixedRoomPricingBreakdown {
  allocations: {
    roomType: CanonicalRoomType;
    persons: number;
    unitNetPkr: number | null;
    unitRetailPkr: number | null;
    subtotalNetPkr: number | null;
    subtotalRetailPkr: number | null;
  }[];
  totalPersons: number;
  totalNetPkr: number | null;
  totalRetailPkr: number | null;
  hasOnRequestComponents: boolean;
  onRequestNotes: string[];
}

export type TimeWindow = "morning" | "afternoon" | "evening" | "night";

/**
 * Applies Al Ramlah markup strictly on top of positive true TFC net PKR (CONST-DOM-01).
 * Any 0, null, or undefined net rate MUST remain null ("On Request") — NEVER 0 + markupPkr.
 */
export function applyAlRamlahMarkup(
  netPkr: number | null | undefined,
  options: MarkupOptions = {},
): PricedTier {
  if (netPkr === null || netPkr === undefined || !Number.isFinite(netPkr) || netPkr <= 0) {
    return { tfcNetPkr: null, retailPkr: null, onRequest: true };
  }
  const roundedNet = Math.round(netPkr);
  const pctAdd =
    options.markupPercent && options.markupPercent > 0
      ? Math.round((roundedNet * options.markupPercent) / 100)
      : 0;
  const flatAdd =
    options.markupPkr && options.markupPkr > 0 ? Math.round(options.markupPkr) : 0;

  return {
    tfcNetPkr: roundedNet,
    retailPkr: roundedNet + pctAdd + flatAdd,
    onRequest: false,
  };
}

/**
 * Computes true TFC net PKR from selling price and optional agent incentive (CONST-DOM-01).
 */
export function normalizeTfcNetPkr(
  sellingPkr: number | null | undefined,
  incentivePkr: number | null | undefined = 0,
): number | null {
  if (sellingPkr === null || sellingPkr === undefined || !Number.isFinite(sellingPkr) || sellingPkr <= 0) {
    return null;
  }
  const inc =
    incentivePkr && Number.isFinite(incentivePkr) && incentivePkr > 0
      ? incentivePkr
      : 0;
  if (inc >= sellingPkr) {
    logger.warn("TFC package incentive meets or exceeds selling price", {
      sellingPkr,
      incentivePkr: inc,
    });
    return null;
  }
  const net = Math.round(sellingPkr - inc);
  return net > 0 ? net : null;
}

export function computeInfantRetailPkr(
  infantNetPkr: number | null | undefined,
  options: MarkupOptions = {},
): number | null {
  if (
    infantNetPkr === null ||
    infantNetPkr === undefined ||
    !Number.isFinite(infantNetPkr) ||
    infantNetPkr <= 0
  ) {
    return null;
  }
  const roundedNet = Math.round(infantNetPkr);
  const pct =
    options.markupPercent &&
    Number.isFinite(options.markupPercent) &&
    options.markupPercent > 0
      ? options.markupPercent
      : 0;
  const flat =
    options.markupPkr &&
    Number.isFinite(options.markupPkr) &&
    options.markupPkr > 0
      ? options.markupPkr
      : 0;
  if (pct === 0 && flat === 0) {
    return roundedNet;
  }
  const pctAdd = pct > 0 ? Math.round((roundedNet * pct) / 100) : 0;
  const flatAdd = flat > 0 ? Math.round(flat * 0.25) : 0;
  const effectiveAdd = Math.max(DEFAULT_INFANT_RETAIL_MARKUP_PKR, pctAdd + flatAdd);
  return roundedNet + effectiveAdd;
}

/**
 * Haramain Family, Bed & Seat Math (CONST-DOM-02):
 * billableSeats = Adults + ChildrenWithBed + ChildrenWithoutBed.
 * Infants consume 0 flight seats and 0 hotel beds.
 */
export function computeFamilyPricing(params: {
  roomType: CanonicalRoomType;
  adultNetPkr: number | null;
  childWithoutBedNetPkr: number | null;
  infantNetPkr: number | null;
  party: FamilyParty;
  markup?: MarkupOptions;
}): FamilyPricingBreakdown {
  const { roomType, party, markup } = params;
  const billableSeats =
    party.adults + party.childrenWithBed + party.childrenWithoutBed;
  const adultTier = applyAlRamlahMarkup(params.adultNetPkr, markup);
  const cwbTier = applyAlRamlahMarkup(params.childWithoutBedNetPkr, markup);
  const infantTier = applyAlRamlahMarkup(params.infantNetPkr, {});

  const notes: string[] = [];
  let totalNet = 0;
  let totalRetail = 0;
  let missingCore = false;

  const bedPax = party.adults + party.childrenWithBed;
  if (bedPax > 0) {
    if (adultTier.onRequest || adultTier.tfcNetPkr === null || adultTier.retailPkr === null) {
      missingCore = true;
      notes.push(`${roomType} room rate is On Request`);
    } else {
      totalNet += bedPax * adultTier.tfcNetPkr;
      totalRetail += bedPax * adultTier.retailPkr;
    }
  }

  if (party.childrenWithoutBed > 0) {
    if (cwbTier.onRequest || cwbTier.tfcNetPkr === null || cwbTier.retailPkr === null) {
      notes.push("Child without bed rate is On Request");
    } else {
      totalNet += party.childrenWithoutBed * cwbTier.tfcNetPkr;
      totalRetail += party.childrenWithoutBed * cwbTier.retailPkr;
    }
  }

  const infantRetail = computeInfantRetailPkr(params.infantNetPkr, markup);

  if (party.infants > 0) {
    if (infantTier.onRequest || infantTier.tfcNetPkr === null || infantRetail === null) {
      notes.push("Infant fare is On Request / TBC");
    } else {
      totalNet += party.infants * infantTier.tfcNetPkr;
      totalRetail += party.infants * infantRetail;
    }
  }

  const hasOnRequestComponents = notes.length > 0;
  return {
    roomType,
    billableSeats,
    adultUnitNetPkr: adultTier.tfcNetPkr,
    adultUnitRetailPkr: adultTier.retailPkr,
    childWithoutBedUnitNetPkr: cwbTier.tfcNetPkr,
    infantUnitNetPkr: infantTier.tfcNetPkr,
    totalNetPkr: missingCore ? null : totalNet,
    totalRetailPkr: missingCore ? null : totalRetail,
    confirmedBaseNetPkr: missingCore ? null : totalNet,
    confirmedBaseTotalPkr: missingCore ? null : totalRetail,
    allComponentsConfirmed: !missingCore && !hasOnRequestComponents,
    hasOnRequestComponents,
    onRequestNotes: notes,
  };
}

/**
 * Split / mixed-room family allocation pricing (e.g. 1 Triple + 1 Double for a family of 5).
 */
export function computeMixedRoomPricing(
  roomRates: Record<CanonicalRoomType, PricedTier>,
  allocations: RoomAllocationItem[],
): MixedRoomPricingBreakdown {
  let totalNet = 0;
  let totalRetail = 0;
  let totalPersons = 0;
  let missingAny = false;
  const notes: string[] = [];

  const breakdown = allocations.map((item) => {
    totalPersons += item.persons;
    const tier = roomRates[item.roomType];
    if (!tier || tier.onRequest || tier.tfcNetPkr === null || tier.retailPkr === null) {
      missingAny = true;
      notes.push(`${item.roomType} (${item.persons} pax) is On Request`);
      return {
        roomType: item.roomType,
        persons: item.persons,
        unitNetPkr: null,
        unitRetailPkr: null,
        subtotalNetPkr: null,
        subtotalRetailPkr: null,
      };
    }
    const subNet = tier.tfcNetPkr * item.persons;
    const subRetail = tier.retailPkr * item.persons;
    totalNet += subNet;
    totalRetail += subRetail;
    return {
      roomType: item.roomType,
      persons: item.persons,
      unitNetPkr: tier.tfcNetPkr,
      unitRetailPkr: tier.retailPkr,
      subtotalNetPkr: subNet,
      subtotalRetailPkr: subRetail,
    };
  });

  return {
    allocations: breakdown,
    totalPersons,
    totalNetPkr: missingAny ? null : totalNet,
    totalRetailPkr: missingAny ? null : totalRetail,
    hasOnRequestComponents: missingAny,
    onRequestNotes: notes,
  };
}

export function parseDistanceMeters(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  // Range in km (e.g. "0.5-0.8 km" -> 800) or single km (e.g. "1.2 km" -> 1200)
  const kmRangeMatch = trimmed.match(
    /(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*km\b/,
  );
  if (kmRangeMatch?.[2]) {
    const val = Number(kmRangeMatch[2]) * 1000;
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  }
  const kmMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*km\b/);
  if (kmMatch?.[1]) {
    const val = Number(kmMatch[1]) * 1000;
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  }

  // Range in meters (incl. "merter" typo) -> upper bound (e.g. "(500-550 METER)" -> 550)
  const meterRangeMatch = trimmed.match(
    /(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*(?:m(?:e?r?t(?:er|re)s?|trs?)?)\b/,
  );
  if (meterRangeMatch?.[2]) {
    const val = Number(meterRangeMatch[2]);
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  }

  // Single meter value with explicit unit (incl. "merter", "mtr", "metres", "m")
  const meterUnitMatch = trimmed.match(
    /(\d+(?:\.\d+)?)\s*(?:m(?:e?r?t(?:er|re)s?|trs?)?)\b/,
  );
  if (meterUnitMatch?.[1]) {
    const val = Number(meterUnitMatch[1]);
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  }

  // Bare numeric or numeric range (e.g. structured distance field "500" or "500-550")
  const bareRangeMatch = trimmed.match(
    /^\s*(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*$/,
  );
  if (bareRangeMatch?.[2]) {
    const val = Number(bareRangeMatch[2]);
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  }
  const bareNumMatch = trimmed.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
  if (bareNumMatch?.[1]) {
    const val = Number(bareNumMatch[1]);
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  }

  return null;
}

export function isShuttleHotel(name: string, _distanceMeters?: number | null): boolean {
  return /shuttle/i.test(name);
}

export function parseSingleBaggageKg(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const pcMatches = [...trimmed.matchAll(/(\d+)\s*PC\s*[x×*]\s*(\d+)/gi)];
  if (pcMatches.length > 0) {
    const first = pcMatches[0];
    if (first?.[1] && first?.[2]) {
      const total = Number(first[1]) * Number(first[2]);
      return Number.isFinite(total) && total > 0 ? total : null;
    }
  }

  const plusNums = trimmed
    .split(/\s*\+\s*/)
    .flatMap((part) => [...part.matchAll(/(?<!\d)(\d+)(?!\d)/g)].map((m) => Number(m[1])))
    .filter((n) => Number.isFinite(n));
  if (plusNums.length > 0) {
    const checkedPieces = plusNums.filter((n) => n >= 15);
    if (checkedPieces.length > 0) {
      return checkedPieces.reduce((sum, n) => sum + n, 0);
    }
  }

  const fallback = trimmed.match(/(?<!\d)(\d{2,3})(?!\d)/);
  if (!fallback?.[1]) return null;
  const val = Number(fallback[1]);
  return Number.isFinite(val) && val >= 10 ? val : null;
}

export function classifyTimeWindow(timeStr: string | null | undefined): TimeWindow | null {
  if (!timeStr) return null;
  const m = timeStr.match(/^(\d{1,2}):(\d{2})/);
  if (!m?.[1]) return null;
  const hour = Number(m[1]);
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 22) return "evening";
  return "night";
}
