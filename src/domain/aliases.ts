export type CanonicalRoomType = "sharing" | "quint" | "quad" | "triple" | "double";

export const KSA_AIRPORTS = new Set([
  "JED",
  "MED",
  "RUH",
  "DMM",
  "ELQ",
  "TUU",
  "AHB",
  "TIF",
  "YNB",
  "GIZ",
  "HAS",
  "ULH",
]);
export const UAE_AIRPORTS = new Set(["DXB", "SHJ", "AUH", "RKT", "DWC"]);
export const GULF_AIRPORTS = new Set(["MCT", "BAH", "KWI", "DOH"]);

const AIRPORT_ALIASES: Record<string, string> = {
  lahore: "LHE",
  lhe: "LHE",
  islamabad: "ISB",
  isb: "ISB",
  karachi: "KHI",
  khi: "KHI",
  multan: "MUX",
  mux: "MUX",
  sialkot: "SKT",
  skt: "SKT",
  peshawar: "PEW",
  pew: "PEW",
  faisalabad: "LYP",
  lyp: "LYP",
  quetta: "UET",
  uet: "UET",
  "dg khan": "DGK",
  "dera ghazi khan": "DGK",
  dgk: "DGK",
  "rahim yar khan": "RYK",
  ryk: "RYK",
  bahawalpur: "BWP",
  bwp: "BWP",
  gwadar: "GWD",
  gwd: "GWD",
  turbat: "TUK",
  tuk: "TUK",
  skardu: "KDU",
  kdu: "KDU",
  sukkur: "SKZ",
  skz: "SKZ",
  jeddah: "JED",
  jed: "JED",
  madinah: "MED",
  medina: "MED",
  madina: "MED",
  med: "MED",
  riyadh: "RUH",
  ruh: "RUH",
  dammam: "DMM",
  dmm: "DMM",
  yanbu: "YNB",
  ynb: "YNB",
  jizan: "GIZ",
  gizan: "GIZ",
  giz: "GIZ",
  hail: "HAS",
  has: "HAS",
  "al ula": "ULH",
  ulh: "ULH",
  dubai: "DXB",
  dxb: "DXB",
  sharjah: "SHJ",
  shj: "SHJ",
  "abu dhabi": "AUH",
  auh: "AUH",
  kuwait: "KWI",
  kwi: "KWI",
  muscat: "MCT",
  mct: "MCT",
  bahrain: "BAH",
  bah: "BAH",
  doha: "DOH",
  doh: "DOH",
  taif: "TIF",
  tif: "TIF",
  elq: "ELQ",
  gassim: "ELQ",
  qassim: "ELQ",
  tuu: "TUU",
  tabuk: "TUU",
  ahb: "AHB",
  abha: "AHB",
  rkt: "RKT",
  "ras al khaimah": "RKT",
  istanbul: "IST",
  ist: "IST",
  saw: "SAW",
  lhr: "LHR",
  lgw: "LGW",
  man: "MAN",
  bhx: "BHX",
  lon: "LON",
  london: "LON",
  manchester: "MAN",
  birmingham: "BHX",
};

const AIRLINE_ALIASES: Record<string, string> = {
  sv: "Saudia",
  sva: "Saudia",
  saudia: "Saudia",
  "saudia airlines": "Saudia",
  "saudia airlnes": "Saudia",
  "saudi airline": "Saudia",
  "saudi airlines": "Saudia",
  pk: "PIA",
  pia: "PIA",
  "pakistan international airlines": "PIA",
  pa: "Airblue",
  abq: "Airblue",
  airblue: "Airblue",
  "air blue": "Airblue",
  er: "SereneAir",
  serene: "SereneAir",
  sereneair: "SereneAir",
  "serene air": "SereneAir",
  pf: "AirSial",
  asl: "AirSial",
  airsial: "AirSial",
  "air sial": "AirSial",
  "9p": "Fly Jinnah",
  fjl: "Fly Jinnah",
  "fly jinnah": "Fly Jinnah",
  "fly jinah": "Fly Jinnah",
  flyjinnah: "Fly Jinnah",
  xy: "Flynas",
  kne: "Flynas",
  flynas: "Flynas",
  f3: "Flyadeal",
  fad: "Flyadeal",
  flyadeal: "Flyadeal",
  ek: "Emirates",
  uae: "Emirates",
  emirates: "Emirates",
  ey: "Etihad",
  etd: "Etihad",
  etihad: "Etihad",
  qr: "Qatar Airways",
  qtr: "Qatar Airways",
  qatar: "Qatar Airways",
  "qatar airways": "Qatar Airways",
  g9: "Air Arabia",
  "air arabia": "Air Arabia",
  wy: "Oman Air",
  oma: "Oman Air",
  "oman air": "Oman Air",
  gf: "Gulf Air",
  gfa: "Gulf Air",
  "gulf air": "Gulf Air",
  j9: "Jazeera Airways",
  jzr: "Jazeera Airways",
  jazeera: "Jazeera Airways",
  "jazeera airways": "Jazeera Airways",
  ku: "Kuwait Airways",
  kac: "Kuwait Airways",
  "kuwait airways": "Kuwait Airways",
  fz: "flydubai",
  fdb: "flydubai",
  flydubai: "flydubai",
  ov: "SalamAir",
  salamair: "SalamAir",
  "salam air": "SalamAir",
  rx: "Riyadh Air",
  "riyadh air": "Riyadh Air",
  tk: "Turkish Airlines",
  thy: "Turkish Airlines",
  turkish: "Turkish Airlines",
  "turkish airlines": "Turkish Airlines",
  ba: "British Airways",
  baw: "British Airways",
  "british airways": "British Airways",
  ul: "SriLankan Airlines",
  alk: "SriLankan Airlines",
  srilankan: "SriLankan Airlines",
  "srilankan airlines": "SriLankan Airlines",
};

const CANONICAL_AIRLINE_IATA: Record<string, string> = {
  Saudia: "SV",
  PIA: "PK",
  Airblue: "PA",
  SereneAir: "ER",
  AirSial: "PF",
  "Fly Jinnah": "9P",
  Flynas: "XY",
  Flyadeal: "F3",
  Emirates: "EK",
  Etihad: "EY",
  "Qatar Airways": "QR",
  "Air Arabia": "G9",
  "Oman Air": "WY",
  "Gulf Air": "GF",
  "Jazeera Airways": "J9",
  "Kuwait Airways": "KU",
  flydubai: "FZ",
  SalamAir: "OV",
  "Riyadh Air": "RX",
  "Turkish Airlines": "TK",
  "British Airways": "BA",
  "SriLankan Airlines": "UL",
};

const ICAO_TO_IATA_PREFIX: Record<string, string> = {
  SVA: "SV",
  PIA: "PK",
  ABQ: "PA",
  ASL: "PF",
  FJL: "9P",
  KNE: "XY",
  FAD: "F3",
  UAE: "EK",
  ETD: "EY",
  QTR: "QR",
  OMA: "WY",
  GFA: "GF",
  JZR: "J9",
  KAC: "KU",
  FDB: "FZ",
  THY: "TK",
  BAW: "BA",
  ALK: "UL",
};

const SORTED_AIRPORT_ALIASES = Object.entries(AIRPORT_ALIASES).sort(
  (a, b) => b[0].length - a[0].length,
);

export function normalizeAirportCode(input: string): string {
  const trimmed = input.trim();
  const cleaned = trimmed.toLowerCase().replace(/\s+/g, " ");
  if (AIRPORT_ALIASES[cleaned]) return AIRPORT_ALIASES[cleaned];
  const codeMatch = cleaned.match(/\(([a-z]{3})\)/i);
  if (codeMatch?.[1]) return codeMatch[1].toUpperCase();
  const leadingParenMatch = trimmed.match(/^([A-Za-z]{3})\s*\(/);
  if (leadingParenMatch?.[1]) return leadingParenMatch[1].toUpperCase();
  if (/^[a-z]{3}$/i.test(cleaned)) return cleaned.toUpperCase();
  for (const [alias, code] of SORTED_AIRPORT_ALIASES) {
    if (cleaned.includes(alias)) return code;
  }
  return trimmed.toUpperCase();
}

export function normalizeAirlineName(input: string): string {
  const cleaned = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (AIRLINE_ALIASES[cleaned]) return AIRLINE_ALIASES[cleaned];
  for (const [alias, canonical] of Object.entries(AIRLINE_ALIASES)) {
    if (alias.length >= 3 && cleaned.includes(alias)) return canonical;
  }
  return input.trim();
}

/**
 * Strict anchored tri-state meal parser:
 * - Positive ("Yes", "True", "Included", "Meal Included", "1") -> true
 * - Explicit negative ("No", "False", "Not Included", "No Meal", "Without Meal", "None", "0") -> false
 * - Blank / unrecognized -> null
 */
export function parseMealBoolean(rawMeal: string | null | undefined): boolean | null {
  const cleaned = rawMeal?.trim() ?? "";
  if (!cleaned) return null;
  if (/^(?:yes|true|included|meal\s+included|1)$/i.test(cleaned)) return true;
  if (/^(?:no|false|not\s+included|no\s+meal|without\s+meal|none|0)$/i.test(cleaned)) {
    return false;
  }
  return null;
}

export function resolveAirlineIataCode(
  airlineName?: string | null,
  flightNumber?: string | null,
  explicitShortName?: string | null,
): string | null {
  const shortClean = explicitShortName?.trim().toUpperCase() ?? "";
  if (/^[A-Z0-9]{2}$/.test(shortClean)) {
    return shortClean;
  }
  const shortIcao = ICAO_TO_IATA_PREFIX[shortClean];
  if (shortIcao) {
    return shortIcao;
  }
  if (airlineName) {
    const canonical = normalizeAirlineName(airlineName);
    const mapped = CANONICAL_AIRLINE_IATA[canonical];
    if (mapped) return mapped;
  }
  if (flightNumber) {
    const fnUpper = flightNumber.trim().toUpperCase();
    const icaoMatch = fnUpper.match(/^([A-Z]{3})\s*-?\s*\d+/);
    const mappedIcao = icaoMatch?.[1] ? ICAO_TO_IATA_PREFIX[icaoMatch[1]] : undefined;
    if (mappedIcao) {
      return mappedIcao;
    }
    const iataMatch = fnUpper.match(/^(9P|F3|G9|J9|[A-Z]{2})\s*-?\s*\d+/);
    if (iataMatch?.[1]) return iataMatch[1];
  }
  return null;
}

export function buildFlightSectorSummary(
  flights: ReadonlyArray<{ sectorFrom: string; sectorTo: string }>,
): string {
  if (flights.length === 0) return "LAND-ONLY";
  const codes: string[] = [];
  for (const leg of flights) {
    const from = leg.sectorFrom ? normalizeAirportCode(leg.sectorFrom) : "";
    const to = leg.sectorTo ? normalizeAirportCode(leg.sectorTo) : "";
    if (from && codes[codes.length - 1] !== from) codes.push(from);
    if (to && codes[codes.length - 1] !== to) codes.push(to);
  }
  return codes.join("-") || "LAND-ONLY";
}

const TFC_HOTEL_PAREN_RE = /\([^)]*\)|\[[^\]]*\]/g;
const TFC_TRAILING_CITY_RE = /\s+(?:makkah|madinah|mecca|medina)$/i;
const TFC_INLINE_DIST_RE = /\b\d+(?:\s*-\s*\d+)?\s*(?:k?m|meters?|mtrs?)\b/gi;

export function cleanTfcHotelName(rawName: string): string {
  let out = rawName
    .replace(
      /\b(?:the\s+flight\s+cent(?:re|er)|groups\.tfctours\.com|tfctours?(?:\.com)?|tfc(?:\s*#?\d+)?|tfc-own:[a-f0-9]+)\b/gi,
      " ",
    )
    .replace(TFC_HOTEL_PAREN_RE, " ")
    .replace(TFC_INLINE_DIST_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  const withoutTrailingCity = out.replace(TFC_TRAILING_CITY_RE, "").trim();
  if (withoutTrailingCity.length >= 3) {
    out = withoutTrailingCity;
  }
  return out.replace(/^[\s\-–—/|,:;.*]+|[\s\-–—/|,:;]+$/g, "").trim();
}

export function normalizeRoomType(input: string): CanonicalRoomType | null {
  const c = input.trim().toLowerCase();
  if (c === "sharing" || c === "shared" || c === "share") return "sharing";
  if (c === "quint" || c === "5" || c === "five") return "quint";
  if (c === "quad" || c === "4" || c === "four") return "quad";
  if (c === "triple" || c === "3" || c === "three") return "triple";
  if (c === "double" || c === "2" || c === "two") return "double";
  return null;
}

export function normalizeGroupCategory(input: string): string {
  const c = input.trim().toLowerCase();
  if (!c || c === "all" || c === "all groups") return "ALL";
  if (c.includes("umrah")) return "UMRAH";
  if (c.includes("ksa") || c.includes("saudi")) return "KSA";
  if (c.includes("uae") || c.includes("dubai") || c.includes("sharjah") || c.includes("abu dhabi")) return "UAE";
  if (c.includes("kuwait") || c.includes("kwi")) return "KUWAIT";
  if (c.includes("oman") || c.includes("muscat") || c.includes("mct")) return "OMAN";
  if (c.includes("bahrain") || c.includes("bah")) return "BAHRAIN";
  return input.trim().toUpperCase();
}
