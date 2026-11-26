import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { normalizeRoomType, type CanonicalRoomType } from "./domain/aliases.js";
import { buildAlRamlahStudioExport } from "./formatters/alramlah-studio.js";
import {
  formatAlRamlahTicketWhatsAppQuote,
  formatAlRamlahWhatsAppQuote,
} from "./formatters/whatsapp-quote.js";
import { OUTPUT_ROOT } from "./platform.js";
import { listReadOnlyBookings, type BookingScope, type BookingStatusFilter } from "./site/bookings.js";
import {
  calculateTourCost,
  calculateUmrahLandCost,
  comparePackageVsDiy,
  getCalculatorCatalog,
} from "./site/calculators.js";
import { searchLiveFlights } from "./site/flights.js";
import {
  compareUmrahPackages,
  getInventorySummary,
  getUmrahPackageDetails,
  searchUmrahPackages,
} from "./site/packages.js";
import { getTfcSessionState } from "./site/session.js";
import { getGroupTicketsByIds, searchGroupTickets } from "./site/tickets.js";

const roomAllocationSchema = z.object({
  roomType: z.string().min(1),
  persons: z.number().int().min(1),
});

export const shapes = {
  status: {
    detailed: z
      .boolean()
      .default(true)
      .describe("Read live API-backed agency profile, ledger balance, booking counts, and PSF margin."),
  },
  wait: {
    task_ids: z
      .array(z.string().min(1))
      .optional()
      .describe("Task IDs returned when a slow call answered still_working."),
    timeout_seconds: z
      .number()
      .int()
      .min(1)
      .max(120)
      .default(35)
      .describe("Max seconds to wait before returning current progress."),
  },
  inventory_summary: {
    refresh: z.boolean().default(false).describe("Bypass 180s cache and fetch live inventory."),
  },
  calculator_catalog: {
    city: z.string().optional().describe("Filter hotels by city (e.g. Makkah, Madinah, Dubai)."),
    refresh: z.boolean().default(false),
  },
  packages_search: {
    gateway: z.string().optional().describe("Departure airport or city (e.g. LHE, Lahore, ISB, KHI)."),
    gateways: z.array(z.string()).optional().describe("Multiple allowed departure airports/cities."),
    landingAirport: z.string().optional().describe("Landing Saudi airport (e.g. JED, MED)."),
    airline: z.string().optional().describe("Airline name or code (e.g. Saudia, PIA, SV, PK)."),
    airlines: z.array(z.string()).optional().describe("Multiple allowed airlines."),
    dateFrom: z.string().optional().describe("Earliest departure date YYYY-MM-DD."),
    dateTo: z.string().optional().describe("Latest departure date YYYY-MM-DD."),
    returnDateTo: z.string().optional().describe("Latest return date YYYY-MM-DD."),
    departureWeekdays: z
      .array(z.enum(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]))
      .optional(),
    minDays: z.number().int().min(1).optional(),
    maxDays: z.number().int().min(1).optional(),
    minMakkahNights: z.number().int().min(0).optional(),
    minMadinahNights: z.number().int().min(0).optional(),
    firstCity: z.enum(["Makkah", "Madinah"]).optional(),
    roomTypes: z.array(z.string()).optional().describe("Room tiers: sharing, quint, quad, triple, double."),
    roomAllocations: z
      .array(roomAllocationSchema)
      .optional()
      .describe("Split-room family allocation e.g. [{ roomType: 'triple', persons: 3 }, { roomType: 'double', persons: 2 }]."),
    minBudgetPkr: z.number().positive().optional(),
    maxBudgetPkr: z.number().positive().optional().describe("Max per-person retail PKR budget."),
    maxNetPkr: z.number().positive().optional(),
    minMarginPkr: z.number().min(0).optional(),
    maxMakkahDistanceMeters: z.number().int().min(0).optional(),
    maxMadinahDistanceMeters: z.number().int().min(0).optional(),
    distanceBandsMeters: z.array(z.number().int().positive()).optional().describe("Progressive Haram distance bands e.g. [500, 600, 800]."),
    excludeShuttle: z.boolean().optional(),
    madinahWalkingOnly: z.boolean().optional(),
    minHotelStars: z.number().int().min(1).max(5).optional(),
    hotelQuery: z.string().optional(),
    makkahHotelQuery: z.string().optional(),
    madinahHotelQuery: z.string().optional(),
    excludeHotelQuery: z.string().optional(),
    makkahRoadQuery: z.string().optional(),
    minOutboundBaggageKg: z.number().int().min(0).optional(),
    minReturnBaggageKg: z.number().int().min(0).optional(),
    departureTimeWindow: z.enum(["morning", "afternoon", "evening", "night"]).optional(),
    excludeLateNightReturn: z.boolean().optional(),
    minRooms: z.number().int().min(1).optional(),
    adults: z.number().int().min(1).optional(),
    childrenWithBed: z.number().int().min(0).optional(),
    childrenWithoutBed: z.number().int().min(0).optional(),
    infants: z.number().int().min(0).optional(),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    groupByFlight: z.boolean().optional(),
    sortBy: z.enum(["price_asc", "price_desc", "distance_asc", "date_asc"]).optional(),
    limit: z.number().int().min(0).max(100).optional(),
    refresh: z.boolean().optional(),
  },
  packages_compare: {
    packageIds: z.array(z.string().min(1)).min(1).max(10).describe("Package IDs or names (e.g. ['TFC 797', 'TFC 798'])."),
    adults: z.number().int().min(1).optional(),
    childrenWithBed: z.number().int().min(0).optional(),
    childrenWithoutBed: z.number().int().min(0).optional(),
    infants: z.number().int().min(0).optional(),
    roomType: z.string().optional(),
    roomAllocations: z.array(roomAllocationSchema).optional(),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    refresh: z.boolean().optional(),
  },
  package_details: {
    packageId: z.string().min(1).describe("Package _id or packageName (e.g. 'TFC 797')."),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    refresh: z.boolean().optional(),
  },
  group_tickets_search: {
    category: z.string().optional().describe("Category: ALL, UMRAH, KSA, UAE, KUWAIT, OMAN, BAHRAIN."),
    origin: z.string().optional(),
    destination: z.string().optional(),
    airline: z.string().optional(),
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
    returnDateTo: z.string().optional(),
    minSeats: z.number().int().min(1).optional(),
    minBaggageKg: z.number().int().min(0).optional(),
    mealIncluded: z.boolean().optional(),
    ownGroupsOnly: z.boolean().optional().describe("When true, returns only TFC's own 21 group blocks (with Child/Infant fares)."),
    maxPricePkr: z.number().positive().optional(),
    roundTripOnly: z.boolean().optional(),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    limit: z.number().int().min(0).max(200).optional(),
    refresh: z.boolean().optional(),
  },
  flights_search: {
    tripType: z.enum(["one_way", "round_trip"]).optional(),
    origin: z.string().min(2),
    destination: z.string().min(2),
    departureDate: z.string().min(8).describe("YYYY-MM-DD"),
    returnDate: z.string().optional(),
    directOnly: z.boolean().optional(),
    adults: z.number().int().min(1).max(9).optional(),
    cabin: z.enum(["Economy", "Business", "First"]).optional(),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  },
  umrah_calculator: {
    adults: z.number().int().min(1).default(1),
    children: z.number().int().min(0).optional(),
    infants: z.number().int().min(0).optional(),
    makkahNights: z.number().int().min(0),
    madinahNights: z.number().int().min(0),
    roomMode: z.enum(["sharing", "separate"]).default("sharing").describe("'sharing' picks per-bed Sharing rates; 'separate' picks whole Standard Separate Room rates."),
    makkahHotelQuery: z.string().optional(),
    madinahHotelQuery: z.string().optional(),
    roomsCount: z.number().int().min(1).optional(),
    checkInDate: z.string().optional(),
    withTransportVisa: z.boolean().optional(),
    privateTransportRoute: z.string().optional(),
    vehicleType: z.string().optional().describe("e.g. 'Private Car', 'Staria 6 Person', 'Hiace 09 Seater', 'Private Gmc', 'Sharing By Bus'."),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    refresh: z.boolean().optional(),
  },
  tour_calculator: {
    country: z.string().min(2),
    visaQuery: z.string().optional(),
    visaDurationDays: z.number().int().min(1).optional().describe("Disambiguate e.g. Dubai 30 vs 60 Days Tourist Visa."),
    adults: z.number().int().min(1).default(1),
    children: z.number().int().min(0).optional(),
    infants: z.number().int().min(0).optional(),
    nights: z.number().int().min(0).optional(),
    hotelQuery: z.string().optional(),
    roomsCount: z.number().int().min(1).optional(),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    refresh: z.boolean().optional(),
  },
  package_vs_diy: {
    gateway: z.string().optional(),
    dateFrom: z.string().optional(),
    dateTo: z.string().optional(),
    makkahNights: z.number().int().min(1),
    madinahNights: z.number().int().min(1),
    adults: z.number().int().min(1).optional(),
    roomType: z.enum(["sharing", "quad", "triple", "double"]).optional(),
    markupPkr: z.number().min(0).optional(),
    refresh: z.boolean().optional(),
  },
  bookings_list: {
    scope: z
      .enum(["all", "flights", "groups", "umrah", "umrah_calculator", "tour_calculator"])
      .default("all"),
    status: z.enum(["all", "on hold", "confirmed", "cancelled"]).default("all"),
  },
  format_quote: {
    packageIds: z.array(z.string().min(1)).max(6).optional(),
    ticketIds: z.array(z.string().min(1)).max(6).optional().describe("Group ticket IDs (e.g. 'tfc-own:...' or 'mct:12471') to format as a flight quote."),
    roomTypes: z.array(z.string()).optional(),
    roomAllocations: z.array(roomAllocationSchema).optional(),
    pilgrimName: z.string().optional(),
    customNote: z.string().optional(),
    adults: z.number().int().min(1).optional(),
    childrenWithBed: z.number().int().min(0).optional(),
    childrenWithoutBed: z.number().int().min(0).optional(),
    infants: z.number().int().min(0).optional(),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    refresh: z.boolean().optional(),
  },
  export_alramlah: {
    packageIds: z.array(z.string().min(1)).min(1).max(10),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    saveToFile: z.boolean().default(false).describe("When true, saves JSON to ~/.tfctours-mcp/exports/."),
    refresh: z.boolean().optional(),
  },
} as const;

export interface Core {
  status(args: { detailed?: boolean }): Promise<unknown>;
  inventory_summary(args: { refresh?: boolean }): Promise<unknown>;
  calculator_catalog(args: { city?: string; refresh?: boolean }): Promise<unknown>;
  packages_search(args: z.infer<z.ZodObject<typeof shapes.packages_search>>): Promise<unknown>;
  packages_compare(args: z.infer<z.ZodObject<typeof shapes.packages_compare>>): Promise<unknown>;
  package_details(args: z.infer<z.ZodObject<typeof shapes.package_details>>): Promise<unknown>;
  group_tickets_search(args: z.infer<z.ZodObject<typeof shapes.group_tickets_search>>): Promise<unknown>;
  flights_search(args: z.infer<z.ZodObject<typeof shapes.flights_search>>): Promise<unknown>;
  umrah_calculator(args: z.infer<z.ZodObject<typeof shapes.umrah_calculator>>): Promise<unknown>;
  tour_calculator(args: z.infer<z.ZodObject<typeof shapes.tour_calculator>>): Promise<unknown>;
  package_vs_diy(args: z.infer<z.ZodObject<typeof shapes.package_vs_diy>>): Promise<unknown>;
  bookings_list(args: { scope?: BookingScope; status?: BookingStatusFilter }): Promise<unknown>;
  format_quote(args: z.infer<z.ZodObject<typeof shapes.format_quote>>): Promise<unknown>;
  export_alramlah(args: z.infer<z.ZodObject<typeof shapes.export_alramlah>>): Promise<unknown>;
}

export class LocalCore implements Core {
  status = (args: { detailed?: boolean }) => getTfcSessionState(args.detailed ?? true);
  inventory_summary = (args: { refresh?: boolean }) => getInventorySummary(args.refresh ?? false);
  calculator_catalog = (args: { city?: string; refresh?: boolean }) => getCalculatorCatalog(args);
  packages_search = (args: z.infer<z.ZodObject<typeof shapes.packages_search>>) =>
    searchUmrahPackages(args);
  packages_compare = (args: z.infer<z.ZodObject<typeof shapes.packages_compare>>) =>
    compareUmrahPackages(
      args.packageIds,
      { markupPkr: args.markupPkr, markupPercent: args.markupPercent },
      args.adults !== undefined
        ? {
            adults: args.adults,
            childrenWithBed: args.childrenWithBed ?? 0,
            childrenWithoutBed: args.childrenWithoutBed ?? 0,
            infants: args.infants ?? 0,
          }
        : undefined,
      args.roomType ? (normalizeRoomType(args.roomType) ?? undefined) : undefined,
      args.refresh ?? false,
      args.roomAllocations
        ?.map((a) => {
          const rt = normalizeRoomType(a.roomType);
          return rt ? { roomType: rt, persons: a.persons } : null;
        })
        .filter((a): a is { roomType: CanonicalRoomType; persons: number } => a !== null),
    );
  package_details = (args: z.infer<z.ZodObject<typeof shapes.package_details>>) =>
    getUmrahPackageDetails(
      args.packageId,
      { markupPkr: args.markupPkr, markupPercent: args.markupPercent },
      args.refresh ?? false,
    );
  group_tickets_search = (args: z.infer<z.ZodObject<typeof shapes.group_tickets_search>>) =>
    searchGroupTickets(args);
  flights_search = (args: z.infer<z.ZodObject<typeof shapes.flights_search>>) =>
    searchLiveFlights(args);
  umrah_calculator = (args: z.infer<z.ZodObject<typeof shapes.umrah_calculator>>) =>
    calculateUmrahLandCost(args);
  tour_calculator = (args: z.infer<z.ZodObject<typeof shapes.tour_calculator>>) =>
    calculateTourCost(args);
  package_vs_diy = (args: z.infer<z.ZodObject<typeof shapes.package_vs_diy>>) =>
    comparePackageVsDiy(args);
  bookings_list = (args: { scope?: BookingScope; status?: BookingStatusFilter }) =>
    listReadOnlyBookings(args);

  async format_quote(args: z.infer<z.ZodObject<typeof shapes.format_quote>>) {
    if (args.ticketIds && args.ticketIds.length > 0) {
      const tickets = await getGroupTicketsByIds(
        args.ticketIds,
        { markupPkr: args.markupPkr, markupPercent: args.markupPercent },
        args.refresh ?? false,
      );
      return {
        redactedWholesaleAndSupplier: true,
        quoteType: "group_tickets",
        ticketCount: tickets.length,
        whatsappQuote: formatAlRamlahTicketWhatsAppQuote(tickets, {
          pilgrimName: args.pilgrimName,
          customNote: args.customNote,
        }),
      };
    }

    if (!args.packageIds || args.packageIds.length === 0) {
      throw new Error("Provide either packageIds[] or ticketIds[] to tfc_format_quote.");
    }

    const rooms = (args.roomTypes ?? [])
      .map(normalizeRoomType)
      .filter((r): r is CanonicalRoomType => r !== null);
    const normalizedAllocations = args.roomAllocations
      ?.map((a) => {
        const rt = normalizeRoomType(a.roomType);
        return rt ? { roomType: rt, persons: a.persons } : null;
      })
      .filter((a): a is { roomType: CanonicalRoomType; persons: number } => a !== null);

    const compared = await compareUmrahPackages(
      args.packageIds,
      { markupPkr: args.markupPkr, markupPercent: args.markupPercent },
      args.adults !== undefined
        ? {
            adults: args.adults,
            childrenWithBed: args.childrenWithBed ?? 0,
            childrenWithoutBed: args.childrenWithoutBed ?? 0,
            infants: args.infants ?? 0,
          }
        : undefined,
      rooms[0],
      args.refresh ?? false,
      normalizedAllocations,
    );
    const quote = formatAlRamlahWhatsAppQuote(compared.packages, {
      roomTypes: rooms.length > 0 ? rooms : undefined,
      pilgrimName: args.pilgrimName,
      customNote: args.customNote,
    });
    return {
      redactedWholesaleAndSupplier: true,
      quoteType: "umrah_packages",
      packageCount: compared.packages.length,
      whatsappQuote: quote,
    };
  }

  async export_alramlah(args: z.infer<z.ZodObject<typeof shapes.export_alramlah>>) {
    const compared = await compareUmrahPackages(
      args.packageIds,
      { markupPkr: args.markupPkr, markupPercent: args.markupPercent },
      undefined,
      undefined,
      args.refresh ?? false,
    );
    const payload = buildAlRamlahStudioExport(compared.packages);
    if (args.saveToFile) {
      mkdirSync(OUTPUT_ROOT, { recursive: true });
      const filePath = join(OUTPUT_ROOT, `alramlah-studio-${Date.now()}.json`);
      writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
      return { ...payload, savedFilePath: filePath };
    }
    return payload;
  }
}
