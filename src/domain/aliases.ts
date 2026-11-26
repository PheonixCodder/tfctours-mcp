export type CanonicalRoomType = "sharing" | "quint" | "quad" | "triple" | "double";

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
  jeddah: "JED",
  jed: "JED",
  madinah: "MED",
  medina: "MED",
  med: "MED",
  riyadh: "RUH",
  ruh: "RUH",
  dammam: "DMM",
  dmm: "DMM",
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
};

const AIRLINE_ALIASES: Record<string, string> = {
  sv: "Saudia",
  saudia: "Saudia",
  "saudia airlines": "Saudia",
  "saudia airlnes": "Saudia",
  "saudi airline": "Saudia",
  "saudi airlines": "Saudia",
  pk: "PIA",
  pia: "PIA",
  "pakistan international airlines": "PIA",
  pa: "Airblue",
  airblue: "Airblue",
  "air blue": "Airblue",
  er: "SereneAir",
  serene: "SereneAir",
  sereneair: "SereneAir",
  "serene air": "SereneAir",
  pf: "AirSial",
  airsial: "AirSial",
  "air sial": "AirSial",
  "9p": "Fly Jinnah",
  "fly jinnah": "Fly Jinnah",
  "fly jinah": "Fly Jinnah",
  flyjinnah: "Fly Jinnah",
  xy: "Flynas",
  flynas: "Flynas",
  f3: "Flyadeal",
  flyadeal: "Flyadeal",
  ek: "Emirates",
  emirates: "Emirates",
  ey: "Etihad",
  etihad: "Etihad",
  qr: "Qatar Airways",
  qatar: "Qatar Airways",
  g9: "Air Arabia",
  "air arabia": "Air Arabia",
  wy: "Oman Air",
  "oman air": "Oman Air",
  gf: "Gulf Air",
  "gulf air": "Gulf Air",
  j9: "Jazeera Airways",
  jazeera: "Jazeera Airways",
  ku: "Kuwait Airways",
  fz: "flydubai",
  flydubai: "flydubai",
};

export function normalizeAirportCode(input: string): string {
  const cleaned = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (AIRPORT_ALIASES[cleaned]) return AIRPORT_ALIASES[cleaned];
  const codeMatch = cleaned.match(/\(([a-z]{3})\)/i);
  if (codeMatch?.[1]) return codeMatch[1].toUpperCase();
  if (/^[a-z]{3}$/i.test(cleaned)) return cleaned.toUpperCase();
  for (const [alias, code] of Object.entries(AIRPORT_ALIASES)) {
    if (cleaned.includes(alias)) return code;
  }
  return input.trim().toUpperCase();
}

export function normalizeAirlineName(input: string): string {
  const cleaned = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (AIRLINE_ALIASES[cleaned]) return AIRLINE_ALIASES[cleaned];
  for (const [alias, canonical] of Object.entries(AIRLINE_ALIASES)) {
    if (alias.length >= 3 && cleaned.includes(alias)) return canonical;
  }
  return input.trim();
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
