#!/usr/bin/env node
import { LocalCore, type Core } from "./core.js";
import { ensureCoordinator } from "./server.js";
import type { BookingScope, BookingStatusFilter } from "./site/bookings.js";

const [, , cmd = "status", ...rest] = process.argv;

export async function dispatchCliCommand(
  core: Core,
  command: string = cmd,
  args: string[] = rest,
): Promise<unknown> {
  const getFlag = (name: string): string | undefined => {
    const idx = args.indexOf(`--${name}`);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const getNumFlag = (name: string): number | undefined => {
    const val = getFlag(name);
    if (val === undefined) return undefined;
    const n = Number(val);
    return Number.isFinite(n) ? n : undefined;
  };
  const groupByFlightMatrixDefault =
    !args.includes("--flat") && !args.includes("--no-group-by-flight-matrix");

  switch (command) {
    case "status":
      return core.status({ detailed: true });
    case "inventory":
      return core.inventory_summary({ refresh: args.includes("--refresh") });
    case "calc-catalog":
      return core.calculator_catalog({
        city: getFlag("city"),
        refresh: args.includes("--refresh"),
      });
    case "packages":
      return core.packages_search({
        gateway: getFlag("gateway"),
        airline: getFlag("airline"),
        dateFrom: getFlag("from"),
        dateTo: getFlag("to"),
        minDays: getNumFlag("min-days"),
        maxDays: getNumFlag("max-days"),
        maxBudgetPkr: getNumFlag("max-budget"),
        maxMakkahDistanceMeters: getNumFlag("max-distance"),
        excludeShuttle: args.includes("--walking-only"),
        markupPkr: getNumFlag("markup"),
        groupByFlight: args.includes("--group-by-flight"),
        limit: getNumFlag("limit") ?? 10,
        refresh: args.includes("--refresh"),
      });
    case "tickets":
      return core.group_tickets_search({
        category: getFlag("category") ?? "ALL",
        origin: getFlag("origin"),
        destination: getFlag("destination"),
        airline: getFlag("airline"),
        minSeats: getNumFlag("seats"),
        minBaggageKg: getNumFlag("min-baggage"),
        ownGroupsOnly: args.includes("--own-only"),
        maxPricePkr: getNumFlag("max-price"),
        limit: getNumFlag("limit") ?? 15,
        refresh: args.includes("--refresh"),
      });
    case "umrah-calc":
      return core.umrah_calculator({
        adults: getNumFlag("adults") ?? 1,
        makkahNights: getNumFlag("makkah-nights") ?? 7,
        madinahNights: getNumFlag("madinah-nights") ?? 7,
        roomMode: getFlag("room-mode") === "separate" ? "separate" : "sharing",
        makkahHotelQuery: getFlag("makkah-hotel"),
        madinahHotelQuery: getFlag("madinah-hotel"),
        vehicleType: getFlag("vehicle"),
        markupPkr: getNumFlag("markup"),
      });
    case "tour-calc":
      return core.tour_calculator({
        country: getFlag("country") ?? "DUBAI",
        visaDurationDays: getNumFlag("visa-days"),
        adults: getNumFlag("adults") ?? 1,
        nights: getNumFlag("nights") ?? 0,
      });
    case "vs-diy":
      return core.package_vs_diy({
        gateway: getFlag("gateway"),
        makkahNights: getNumFlag("makkah-nights") ?? 10,
        madinahNights: getNumFlag("madinah-nights") ?? 10,
        adults: getNumFlag("adults") ?? 1,
        roomType: (getFlag("room-type") as "sharing" | "quad" | "triple" | "double" | undefined) ?? "sharing",
      });
    case "bookings":
      return core.bookings_list({
        scope: (getFlag("scope") as BookingScope | undefined) ?? "all",
        status: (getFlag("status") as BookingStatusFilter | undefined) ?? "all",
      });
    case "quote":
      return core.format_quote({
        packageIds: getFlag("packages")?.split(",").filter(Boolean),
        ticketIds: getFlag("tickets")?.split(",").filter(Boolean),
        pilgrimName: getFlag("name"),
        markupPkr: getNumFlag("markup"),
      });
    case "export":
      return core.export_alramlah({
        packageIds: getFlag("packages")?.split(",").filter(Boolean),
        includePackages: !args.includes("--no-packages"),
        groupByFlightMatrix: groupByFlightMatrixDefault,
        includeCalculatorCatalog: args.includes("--include-calculator-catalog"),
        includeTickets: args.includes("--include-tickets"),
        ticketCategory: getFlag("category"),
        ticketOrigin: getFlag("origin"),
        ticketDestination: getFlag("destination"),
        ticketOwnGroupsOnly: args.includes("--own-only"),
        ticketLimit: getNumFlag("ticket-limit"),
        saveToFile: args.includes("--save"),
        refresh: args.includes("--refresh"),
      });
    case "push":
      return core.push_alramlah({
        packageIds: getFlag("packages")?.split(",").filter(Boolean),
        includePackages: !args.includes("--no-packages"),
        groupByFlightMatrix: groupByFlightMatrixDefault,
        includeCalculatorCatalog: args.includes("--include-calculator-catalog"),
        includeTickets: !args.includes("--no-tickets"),
        ticketCategory: getFlag("category"),
        ticketOrigin: getFlag("origin"),
        ticketDestination: getFlag("destination"),
        ticketOwnGroupsOnly: args.includes("--own-only"),
        ticketLimit: getNumFlag("ticket-limit"),
        syncUrl: getFlag("sync-url"),
        dryRun: args.includes("--dry-run"),
        refresh: args.includes("--refresh"),
      });
    default:
      throw new Error(
        `Unknown CLI command "${command}". Supported: status | inventory | calc-catalog | packages | tickets | umrah-calc | tour-calc | vs-diy | bookings | quote | export | push`,
      );
  }
}

async function main(): Promise<void> {
  const { core, handle } = await ensureCoordinator(new LocalCore());
  try {
    const out = await dispatchCliCommand(core, cmd, rest);
    process.stderr.write(`${JSON.stringify(out, null, 2)}\n`);
  } finally {
    await handle.close();
  }
}

if (!process.env.VITEST) {
  await main();
  process.exit(0);
}
