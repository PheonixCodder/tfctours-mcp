import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { loadAlRamlahSyncConfig } from "./auth-vault.js";
import { normalizeRoomType, type CanonicalRoomType } from "./domain/aliases.js";
import { type NormalizedUmrahPackage } from "./domain/ranking.js";
import {
  buildAlRamlahVendorSyncV2,
  pushAlRamlahVendorSync,
  validateAlRamlahSyncUrl,
  type AlRamlahVendorSyncPayloadV2,
} from "./formatters/alramlah-studio.js";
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
  fetchCalculatorCatalogs,
  getCalculatorCatalog,
} from "./site/calculators.js";
import { searchLiveFlights } from "./site/flights.js";
import {
  compareUmrahPackages,
  fetchRawUmrahPackages,
  getInventorySummary,
  getUmrahPackageDetails,
  isPublicUmrahPackage,
  normalizeRawPackage,
  searchUmrahPackages,
} from "./site/packages.js";
import { getTfcSessionState } from "./site/session.js";
import {
  fetchRawOwnGroupTickets,
  getGroupTicketsByIds,
  searchGroupTickets,
  type NormalizedGroupTicket,
} from "./site/tickets.js";

const roomAllocationSchema = z.object({
  roomType: z.string().min(1),
  persons: z.number().int().min(1),
});

const vendorSyncSharedShape = {
  packageIds: z
    .array(z.string().min(1))
    .max(5000)
    .optional()
    .describe("Optional package IDs or names; when omitted and includePackages is true, exports all live TFC Umrah packages."),
  includePackages: z
    .boolean()
    .optional()
    .describe("Include Full Umrah Packages in packages[] (default true)."),
  groupByFlightMatrix: z
    .boolean()
    .optional()
    .describe("Group packages by flightGroupKey with vendorExternalRef = flightGroupKey and hotelOptions[] (default true)."),
  includeCalculatorCatalog: z
    .boolean()
    .optional()
    .describe("When true, include TFC's Umrah Calculator catalog (active Makkah/Madinah hotels, Umrah visas, and active transport route rates) in calculatorCatalog."),
  ticketIds: z
    .array(z.string().min(1))
    .max(5000)
    .optional()
    .describe("Optional specific group ticket IDs (e.g. 'tfc-own:...', 'mct:12116', 'al-haider:3405')."),
  ticketCategory: z
    .string()
    .optional()
    .describe("Ticket category filter when including tickets: ALL, UMRAH, KSA, UAE, KUWAIT, OMAN, BAHRAIN."),
  ticketOrigin: z.string().optional().describe("Optional ticket origin airport filter (e.g. LHE, ISB)."),
  ticketDestination: z.string().optional().describe("Optional ticket destination airport filter (e.g. JED, RUH, DXB)."),
  ticketAirline: z.string().optional().describe("Optional ticket airline filter."),
  ticketDateFrom: z.string().optional().describe("Optional earliest ticket departure date YYYY-MM-DD."),
  ticketDateTo: z.string().optional().describe("Optional latest ticket departure date YYYY-MM-DD."),
  ticketMinSeats: z.number().int().min(1).optional().describe("Minimum seats available for synced tickets."),
  ticketOwnGroupsOnly: z
    .boolean()
    .optional()
    .describe("When true, include only TFC own group ticket blocks (tfc-own)."),
  ticketLimit: z
    .number()
    .int()
    .min(0)
    .max(10000)
    .optional()
    .describe("Max tickets to include (0 = all matching tickets, up to 10000)."),
  refresh: z.boolean().optional().describe("Bypass 180s TFC cache and fetch live inventory."),
};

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
    limit: z.number().int().min(0).max(10000).optional(),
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
    ...vendorSyncSharedShape,
    includeTickets: z
      .boolean()
      .optional()
      .describe("When true (or when ticket filters are provided), also include group tickets across tfc-own/mct/al-haider in tickets[] (default false)."),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    saveToFile: z.boolean().optional().describe("When true, saves JSON to ~/.tfctours-mcp/exports/ (default false)."),
  },
  exportAlramlah: {
    ...vendorSyncSharedShape,
    includeTickets: z
      .boolean()
      .optional()
      .describe("Unified camelCase alias of export_alramlah. When true (or when ticket filters are provided), also include group tickets across tfc-own/mct/al-haider in tickets[] (default false)."),
    markupPkr: z.number().min(0).optional(),
    markupPercent: z.number().min(0).max(100).optional(),
    saveToFile: z.boolean().optional().describe("When true, saves JSON to ~/.tfctours-mcp/exports/ (default false)."),
  },
  push_alramlah: {
    ...vendorSyncSharedShape,
    includeTickets: z
      .boolean()
      .optional()
      .describe("Include group tickets across tfc-own/mct/al-haider in tickets[] (default true)."),
    syncUrl: z
      .string()
      .url()
      .optional()
      .describe("Optional override Al Ramlah sync endpoint URL (strictly allowlisted to localhost, 127.0.0.1, or https://alramlahtravels.com)."),
    dryRun: z
      .boolean()
      .optional()
      .describe("When true, builds and validates the v2 payload without sending the HTTP POST (default false)."),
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
  exportAlramlah(args: z.infer<z.ZodObject<typeof shapes.exportAlramlah>>): Promise<unknown>;
  push_alramlah(args: z.infer<z.ZodObject<typeof shapes.push_alramlah>>): Promise<unknown>;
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

  private async buildVendorSyncPayload(
    args: z.infer<z.ZodObject<typeof vendorSyncSharedShape>> & {
      includeTickets: boolean;
    },
  ): Promise<AlRamlahVendorSyncPayloadV2> {
    const refresh = args.refresh ?? false;
    let packages: NormalizedUmrahPackage[] = [];
    let ownTicketSeatsById: Map<string, number> | undefined;

    const wantPackages =
      Boolean(args.packageIds && args.packageIds.length > 0) ||
      args.includePackages !== false;

    const hasTicketFilters = Boolean(
      (args.ticketIds && args.ticketIds.length > 0) ||
        args.ticketCategory ||
        args.ticketOrigin ||
        args.ticketDestination ||
        args.ticketAirline ||
        args.ticketDateFrom ||
        args.ticketDateTo ||
        args.ticketMinSeats !== undefined ||
        args.ticketOwnGroupsOnly,
    );
    const wantTickets = Boolean(args.includeTickets || hasTicketFilters);

    let tickets: NormalizedGroupTicket[] = [];
    if (wantTickets) {
      if (args.ticketIds && args.ticketIds.length > 0) {
        tickets = await getGroupTicketsByIds(args.ticketIds, {}, refresh);
      } else {
        const res = await searchGroupTickets({
          category: args.ticketCategory,
          origin: args.ticketOrigin,
          destination: args.ticketDestination,
          airline: args.ticketAirline,
          dateFrom: args.ticketDateFrom,
          dateTo: args.ticketDateTo,
          minSeats: args.ticketMinSeats,
          ownGroupsOnly: args.ticketOwnGroupsOnly,
          limit: args.ticketLimit ?? 0,
          refresh,
        });
        tickets = res.results;
      }
    }

    if (wantPackages) {
      const ownGroups = await fetchRawOwnGroupTickets(wantTickets ? false : refresh);
      ownTicketSeatsById = new Map<string, number>();
      for (const og of ownGroups) {
        const liveSeats = Math.max(
          0,
          Math.round(og.totalSeatsAfterPartial ?? og.totalSeats),
        );
        ownTicketSeatsById.set(og._id, liveSeats);
      }

      const { items } = await fetchRawUmrahPackages(refresh);
      const publicItems = items.filter(isPublicUmrahPackage);
      const normalized = publicItems.map((item) =>
        normalizeRawPackage(item, {}, undefined, undefined, undefined, ownTicketSeatsById),
      );

      if (args.packageIds && args.packageIds.length > 0) {
        const byKey = new Map<string, NormalizedUmrahPackage>();
        for (const pkg of normalized) {
          const idKey = pkg.id.toLowerCase();
          const nameKey = pkg.packageName.toLowerCase();
          if (!byKey.has(idKey)) byKey.set(idKey, pkg);
          if (!byKey.has(nameKey)) byKey.set(nameKey, pkg);
        }
        packages = args.packageIds
          .map((id) => byKey.get(id.trim().toLowerCase()))
          .filter((p): p is NormalizedUmrahPackage => Boolean(p));
      } else {
        packages = normalized;
      }
    }

    const calculatorCatalog =
      args.includeCalculatorCatalog === true
        ? await fetchCalculatorCatalogs(refresh, { includeTourVisas: false })
        : undefined;

    return buildAlRamlahVendorSyncV2({
      packages,
      tickets,
      groupByFlightMatrix: args.groupByFlightMatrix ?? true,
      ...(ownTicketSeatsById ? { ownTicketSeatsById } : {}),
      ...(calculatorCatalog
        ? {
            calculatorCatalog: {
              hotels: calculatorCatalog.hotels.filter((h) => h.isActive),
              umrahVisas: calculatorCatalog.umrahVisas,
              transports: calculatorCatalog.transports.filter(
                (t) => t.status.toLowerCase() === "active",
              ),
            },
          }
        : {}),
    });
  }

  async export_alramlah(args: z.infer<z.ZodObject<typeof shapes.export_alramlah>>) {
    const payload = await this.buildVendorSyncPayload({
      ...args,
      includeTickets: args.includeTickets ?? false,
    });
    if (args.saveToFile) {
      mkdirSync(OUTPUT_ROOT, { recursive: true });
      const filePath = join(OUTPUT_ROOT, `alramlah-vendor-sync-v2-${Date.now()}.json`);
      writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
      return { ...payload, savedFilePath: filePath };
    }
    return payload;
  }

  async exportAlramlah(args: z.infer<z.ZodObject<typeof shapes.exportAlramlah>>) {
    return this.export_alramlah(args);
  }

  async push_alramlah(args: z.infer<z.ZodObject<typeof shapes.push_alramlah>>) {
    const payload = await this.buildVendorSyncPayload({
      ...args,
      includeTickets: args.includeTickets ?? true,
    });
    if (args.dryRun) {
      const cfg = loadAlRamlahSyncConfig();
      const targetUrl = validateAlRamlahSyncUrl(args.syncUrl ?? cfg.syncUrl);
      return {
        ok: true,
        dryRun: true,
        syncUrl: targetUrl.toString(),
        schemaVersion: payload.schemaVersion,
        vendor: payload.vendor,
        packagesReady: payload.packages.length,
        ticketsReady: payload.tickets.length,
        ...(payload.calculatorCatalog
          ? {
              calculatorCatalogReady: {
                hotels: payload.calculatorCatalog.hotels?.length ?? 0,
                visas: payload.calculatorCatalog.visas?.length ?? 0,
                transports: payload.calculatorCatalog.transports?.length ?? 0,
              },
            }
          : {}),
        payload,
      };
    }
    return pushAlRamlahVendorSync(
      payload,
      args.syncUrl ? { syncUrl: args.syncUrl } : undefined,
    );
  }
}
