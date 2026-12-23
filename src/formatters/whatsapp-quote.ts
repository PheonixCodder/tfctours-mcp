import type { CanonicalRoomType } from "../domain/aliases.js";
import { computeInfantRetailPkr } from "../domain/pricing.js";
import type { NormalizedUmrahPackage } from "../domain/ranking.js";
import type { NormalizedGroupTicket } from "../site/tickets.js";

const AGENCY_NAME = "Al Ramlah Travels (سفريات الرملة)";
const AGENCY_CONTACTS = "+92 327 4029701 · +92 319 0462638";
const AGENCY_OFFICE = "Office No. 38, Street 1, Sector C, Askari 10, Airport Road, Lahore Cantt";
const AGENCY_WEB = "https://alramlahtravels.com";

const SUPPLIER_REDACTION_PATTERNS: readonly RegExp[] = [
  /\btfc\s*tours?(?:\.com)?\b/gi,
  /\bgroups\.tfctours\.com\b/gi,
  /\bthe\s+flight\s+cent(?:re|er)\b/gi,
  /\btfc\s+as\s+supplier\b/gi,
  /\btfc\s*#?\d+\b/gi,
  /\btfc-own:[a-f0-9]+\b/gi,
  /\b(?:mct|al-haider):\d+\b/gi,
  /\btfcNetPkr\b/gi,
  /\bincentivePkr\b/gi,
  /\bportalPsfMarginPkr\b/gi,
  /\btfc\b/gi,
];

export function stripSupplierBranding(
  text: string,
  options?: { replaceWith?: string },
): string {
  const replacement = options?.replaceWith ?? "Al Ramlah Offer";
  let out = text;
  for (const re of SUPPLIER_REDACTION_PATTERNS) {
    out = out.replace(re, replacement);
  }
  return out
    .replace(/[^\S\n]{2,}/g, " ")
    .replace(/^[\s\-–—/|,:;.*]+|[\s\-–—/|,:;]+$/g, "")
    .trim();
}

export function stripSupplierBrandingToEmpty(text: string): string {
  return stripSupplierBranding(text, { replaceWith: "" });
}

function formatPkr(amount: number | null): string {
  if (amount === null || amount <= 0) return "On Request";
  return `PKR ${amount.toLocaleString("en-US")}`;
}

/**
 * Formats one or more Umrah packages into a client-safe Al Ramlah Travels WhatsApp quote (CONST-SEC-03).
 * Strictly strips wholesale net costs, margins/incentives, and all supplier identifiers.
 */
export function formatAlRamlahWhatsAppQuote(
  packages: NormalizedUmrahPackage[],
  options?: {
    roomTypes?: CanonicalRoomType[];
    pilgrimName?: string;
    customNote?: string;
  },
): string {
  const rooms: CanonicalRoomType[] =
    options?.roomTypes && options.roomTypes.length > 0
      ? options.roomTypes
      : ["sharing", "quad", "triple", "double"];

  const lines: string[] = [
    `*${AGENCY_NAME}*`,
    options?.pilgrimName
      ? `Assalamu Alaikum ${options.pilgrimName}, here are your curated Umrah package options:`
      : "Assalamu Alaikum, here are your curated Umrah package options:",
    "",
  ];

  packages.forEach((pkg, idx) => {
    const label = packages.length > 1 ? `*Option ${idx + 1}*` : "*Umrah Package Offer*";
    lines.push(`${label} — ${pkg.days} Days (${pkg.sectorPattern || "Return Flight"})`);
    if (pkg.departureDate) {
      lines.push(
        `✈ *Flight:* ${pkg.airlineCanonical || "Airline"} · Dep ${pkg.departureDate}${pkg.returnDate ? ` → Ret ${pkg.returnDate}` : ""}`,
      );
    }
    if (pkg.makkahHotel) {
      const dist = pkg.makkahHotel.distanceMeters
        ? ` (${pkg.makkahHotel.distanceMeters}m${pkg.makkahHotel.isShuttle ? " · Shuttle" : ""})`
        : "";
      const cleanHotel = stripSupplierBrandingToEmpty(pkg.makkahHotel.name) || "Makkah Hotel";
      lines.push(
        `🕋 *Makkah (${pkg.makkahNights}N):* ${cleanHotel}${dist}`,
      );
    }
    if (pkg.madinahHotel) {
      const dist = pkg.madinahHotel.distanceMeters
        ? ` (${pkg.madinahHotel.distanceMeters}m)`
        : "";
      const cleanHotel = stripSupplierBrandingToEmpty(pkg.madinahHotel.name) || "Madinah Hotel";
      lines.push(
        `🕌 *Madinah (${pkg.madinahNights}N):* ${cleanHotel}${dist}`,
      );
    }
    lines.push(
      `📋 *Includes:* ${pkg.visaIncluded ? "Umrah Visa, " : ""}Return Flights, Hotels${pkg.transportRoute ? ", Ground Transport" : ""}`,
    );

    const rateParts = rooms.map(
      (rt) => `${rt.charAt(0).toUpperCase() + rt.slice(1)}: ${formatPkr(pkg.roomRates[rt]?.retailPkr ?? null)}`,
    );
    lines.push(`💰 *Per Person:* ${rateParts.join(" | ")}`);

    if (pkg.mixedRoomPricing && pkg.mixedRoomPricing.totalRetailPkr !== null) {
      const allocDesc = pkg.mixedRoomPricing.allocations
        .map((a) => `${a.persons}x ${a.roomType}`)
        .join(" + ");
      lines.push(
        `👨‍👩‍👧‍👦 *Split-Room Total (${allocDesc}):* ${formatPkr(pkg.mixedRoomPricing.totalRetailPkr)}`,
      );
    } else if (pkg.familyPricing && pkg.familyPricing.totalRetailPkr !== null) {
      lines.push(
        `👨‍👩‍👧‍👦 *Estimated Family Total (${pkg.familyPricing.roomType}):* ${formatPkr(pkg.familyPricing.totalRetailPkr)}${pkg.familyPricing.hasOnRequestComponents ? ` _(${pkg.familyPricing.onRequestNotes.join("; ")})_` : ""}`,
      );
    }
    lines.push("");
  });

  if (options?.customNote) {
    lines.push(`📝 ${stripSupplierBranding(options.customNote)}`);
    lines.push("");
  }

  lines.push(`📞 *Book / Inquire:* ${AGENCY_CONTACTS}`);
  lines.push(`📍 ${AGENCY_OFFICE}`);
  lines.push(`🌐 ${AGENCY_WEB}`);

  return stripSupplierBranding(lines.join("\n"));
}

/**
 * Formats one or more Group Air Tickets into a client-safe Al Ramlah Travels WhatsApp quote (CONST-SEC-03).
 */
export function formatAlRamlahTicketWhatsAppQuote(
  tickets: NormalizedGroupTicket[],
  options?: {
    pilgrimName?: string;
    customNote?: string;
  },
): string {
  const lines: string[] = [
    `*${AGENCY_NAME}*`,
    options?.pilgrimName
      ? `Assalamu Alaikum ${options.pilgrimName}, here are your available group flight seat options:`
      : "Assalamu Alaikum, here are your available group flight seat options:",
    "",
  ];

  tickets.forEach((t, idx) => {
    const label = tickets.length > 1 ? `*Flight Option ${idx + 1}*` : "*Group Flight Offer*";
    lines.push(`${label} — ${t.sector} (${t.isRoundTrip ? "Round Trip" : "One Way"})`);
    lines.push(
      `✈ *Airline:* ${t.airlineCanonical || t.airline} · Dep ${t.departureDate ?? "TBC"}${t.returnDate ? ` → Ret ${t.returnDate}` : ""}`,
    );
    if (t.baggage || t.meal) {
      const mealLabel =
        t.mealIncluded === true
          ? "Included"
          : t.mealIncluded === false
            ? "No"
            : "TBC";
      lines.push(
        `🧳 *Baggage:* ${t.baggage ?? "Standard"} | *Meal:* ${mealLabel}`,
      );
    }
    const fares = [`Adult: ${formatPkr(t.adultRetailPkr)}`];
    if (t.childRetailPkr !== null) fares.push(`Child: ${formatPkr(t.childRetailPkr)}`);
    const infantRetail =
      t.infantRetailPkr !== undefined && t.infantRetailPkr !== null
        ? t.infantRetailPkr
        : computeInfantRetailPkr(t.infantNetPkr);
    if (infantRetail !== null) {
      fares.push(`Infant: ${formatPkr(infantRetail)}`);
    }
    lines.push(`💰 *Fare:* ${fares.join(" | ")}`);
    lines.push("");
  });

  if (options?.customNote) {
    lines.push(`📝 ${stripSupplierBranding(options.customNote)}`);
    lines.push("");
  }

  lines.push(`📞 *Book / Inquire:* ${AGENCY_CONTACTS}`);
  lines.push(`📍 ${AGENCY_OFFICE}`);
  lines.push(`🌐 ${AGENCY_WEB}`);

  return stripSupplierBranding(lines.join("\n"));
}
