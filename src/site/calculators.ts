import { z } from "zod";
import { TFC_BASE_URL } from "../chrome.js";
import {
  applyAlRamlahMarkup,
  type MarkupOptions,
} from "../domain/pricing.js";
import { formatPktTimestamp } from "../platform.js";
import { tfcApiGetJson } from "./api.js";
import { searchUmrahPackages } from "./packages.js";
import { searchGroupTickets } from "./tickets.js";

const CACHE_TTL_MS = 180_000;

const hotelRoomOptionSchema = z.object({
  name: z.string().optional().default("Standard Room"),
  sellingPricePerNight: z.number().optional().default(0),
  capacity: z.number().optional().default(4),
});

const hotelRateSlabSchema = z.object({
  fromDate: z.string().optional().default(""),
  toDate: z.string().optional().default(""),
  roomOptions: z.array(hotelRoomOptionSchema).optional().default([]),
});

const hotelRecordSchema = z.object({
  _id: z.string().optional(),
  hotelName: z.string().optional().default(""),
  name: z.string().optional().default(""),
  city: z.string().optional().default(""),
  country: z.string().optional().default(""),
  distance: z.union([z.number(), z.string()]).nullable().optional(),
  rating: z.number().nullable().optional(),
  isActive: z.boolean().optional().default(true),
  roomOptions: z.array(hotelRoomOptionSchema).optional().default([]),
  rateSlabs: z.array(hotelRateSlabSchema).optional().default([]),
});

const umrahVisaSchema = z.object({
  _id: z.string().optional(),
  visaName: z.string().optional().default(""),
  adultVisaSelling: z.number().optional().default(0),
  childVisaSelling: z.number().optional().default(0),
  infantVisaSelling: z.number().optional().default(0),
});

const transportRateSchema = z.object({
  _id: z.string().optional(),
  selectTransport: z.string().optional().default(""),
  route: z.string().optional().default(""),
  sellingRate: z.number().optional().default(0),
  status: z.string().optional().default("active"),
});

const tourVisaSchema = z.object({
  _id: z.string().optional(),
  visaTitle: z.string().optional().default(""),
  country: z.string().optional().default(""),
  adultSellingPrice: z.number().optional().default(0),
  childSellingPrice: z.number().optional().default(0),
  infantSellingPrice: z.number().optional().default(0),
});

type HotelRecord = z.infer<typeof hotelRecordSchema>;
type HotelRoomOption = z.infer<typeof hotelRoomOptionSchema>;
type UmrahVisaRecord = z.infer<typeof umrahVisaSchema>;
type TransportRateRecord = z.infer<typeof transportRateSchema>;
type TourVisaRecord = z.infer<typeof tourVisaSchema>;

let calcCache: {
  fetchedAt: number;
  fetchedAtPkt: string;
  hotels: HotelRecord[];
  umrahVisas: UmrahVisaRecord[];
  transports: TransportRateRecord[];
  tourVisas: TourVisaRecord[];
} | null = null;

export async function fetchCalculatorCatalogs(refresh = false) {
  const now = Date.now();
  if (!refresh && calcCache && now - calcCache.fetchedAt < CACHE_TTL_MS) {
    return {
      ...calcCache,
      cacheHit: true,
      cacheAgeSeconds: Math.round((now - calcCache.fetchedAt) / 1000),
    };
  }

  const [hotelsRaw, visasRaw, transportRaw, tourVisasRaw] = await Promise.all([
    tfcApiGetJson<{ data?: unknown[] }>("/api/hotels/all"),
    tfcApiGetJson<unknown[]>("/api/ummrah-visa"),
    tfcApiGetJson<{ data?: unknown[] }>("/api/transport-route-rates"),
    tfcApiGetJson<{ data?: unknown[] }>("/api/tour-visa-rates"),
  ]);

  const hotels = z.array(hotelRecordSchema).parse(hotelsRaw.data ?? []);
  const umrahVisas = z.array(umrahVisaSchema).parse(Array.isArray(visasRaw) ? visasRaw : []);
  const transports = z.array(transportRateSchema).parse(transportRaw.data ?? []);
  const tourVisas = z.array(tourVisaSchema).parse(tourVisasRaw.data ?? []);
  const fetchedAtPkt = formatPktTimestamp();

  calcCache = {
    fetchedAt: now,
    fetchedAtPkt,
    hotels,
    umrahVisas,
    transports,
    tourVisas,
  };

  return {
    ...calcCache,
    cacheHit: false,
    cacheAgeSeconds: 0,
  };
}

export function selectRoomOption(
  options: HotelRoomOption[],
  roomMode: "sharing" | "separate" = "sharing",
): HotelRoomOption | null {
  if (options.length === 0) return null;
  if (roomMode === "sharing") {
    const sharing = options.find((o) => /shar/i.test(o.name) || o.capacity === 1);
    if (sharing && sharing.sellingPricePerNight > 0) return sharing;
  } else {
    const sep = options.find((o) => !/shar/i.test(o.name) && o.capacity > 1);
    if (sep && sep.sellingPricePerNight > 0) return sep;
  }
  return options.find((o) => o.sellingPricePerNight > 0) ?? options[0] ?? null;
}

function findHotelRoomQuote(
  hotel: HotelRecord,
  roomMode: "sharing" | "separate",
  checkInDate?: string,
): { optionName: string; nightlyPkr: number; capacity: number; isPerPerson: boolean } | null {
  let pool = hotel.roomOptions;
  if (checkInDate && hotel.rateSlabs.length > 0) {
    const slab = hotel.rateSlabs.find(
      (s) =>
        s.fromDate &&
        s.toDate &&
        checkInDate >= s.fromDate &&
        checkInDate <= s.toDate &&
        s.roomOptions.length > 0,
    );
    if (slab) pool = slab.roomOptions;
  }
  const picked = selectRoomOption(pool, roomMode);
  if (!picked || picked.sellingPricePerNight <= 0) return null;
  const isPerPerson = /shar/i.test(picked.name) || picked.capacity === 1;
  return {
    optionName: picked.name,
    nightlyPkr: Math.round(picked.sellingPricePerNight),
    capacity: picked.capacity,
    isPerPerson,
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
  const catalog = await fetchCalculatorCatalogs(input.refresh ?? false);
  const children = input.children ?? 0;
  const infants = input.infants ?? 0;
  const billablePax = Math.max(1, input.adults + children);
  const roomMode = input.roomMode ?? "sharing";
  const roomsCount = input.roomsCount ?? 1;

  const visa =
    catalog.umrahVisas.find((v) =>
      input.withTransportVisa === false
        ? /without/i.test(v.visaName)
        : /with/i.test(v.visaName),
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

  const makkahHotel = pickHotel(/makk?ah/i, input.makkahHotelQuery);
  const madinahHotel = pickHotel(/madin/i, input.madinahHotelQuery);

  const makkahQuote = makkahHotel
    ? findHotelRoomQuote(makkahHotel, roomMode, input.checkInDate)
    : null;
  const madinahQuote = madinahHotel
    ? findHotelRoomQuote(madinahHotel, roomMode, input.checkInDate)
    : null;

  const makkahUnits = makkahQuote?.isPerPerson ? billablePax : roomsCount;
  const madinahUnits = madinahQuote?.isPerPerson ? billablePax : roomsCount;

  const makkahTotalPkr = makkahQuote ? makkahQuote.nightlyPkr * input.makkahNights * makkahUnits : 0;
  const madinahTotalPkr = madinahQuote ? madinahQuote.nightlyPkr * input.madinahNights * madinahUnits : 0;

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
            roomOption: makkahQuote?.optionName ?? null,
            nights: input.makkahNights,
            nightlyPkr: makkahQuote?.nightlyPkr ?? null,
            totalPkr: makkahTotalPkr,
          }
        : null,
      madinahHotel: madinahHotel
        ? {
            name: madinahHotel.hotelName || madinahHotel.name,
            roomOption: madinahQuote?.optionName ?? null,
            nights: input.madinahNights,
            nightlyPkr: madinahQuote?.nightlyPkr ?? null,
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

  const [pkgRes, ticketRes, landRes] = await Promise.all([
    searchUmrahPackages({
      gateway: input.gateway,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      minDays: Math.max(1, totalDays - 2),
      maxDays: totalDays + 2,
      roomTypes: [roomType],
      markupPkr: input.markupPkr,
      limit: 3,
      refresh: input.refresh,
    }),
    searchGroupTickets({
      category: "UMRAH",
      origin: input.gateway,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      minSeats: adults,
      markupPkr: input.markupPkr,
      limit: 3,
      refresh: input.refresh,
    }),
    calculateUmrahLandCost({
      adults,
      makkahNights: input.makkahNights,
      madinahNights: input.madinahNights,
      roomMode: roomType === "sharing" ? "sharing" : "separate",
      markupPkr: input.markupPkr,
      refresh: input.refresh,
    }),
  ]);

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
