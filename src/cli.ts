#!/usr/bin/env node
import { LocalCore } from "./core.js";
import type { BookingScope, BookingStatusFilter } from "./site/bookings.js";

const core = new LocalCore();
const [, , cmd = "status", ...rest] = process.argv;

function flag(name: string): string | undefined {
  const idx = rest.indexOf(`--${name}`);
  return idx >= 0 ? rest[idx + 1] : undefined;
}

function numFlag(name: string): number | undefined {
  const val = flag(name);
  if (val === undefined) return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

async function main(): Promise<void> {
  let out: unknown;
  switch (cmd) {
    case "status":
      out = await core.status({ detailed: true });
      break;
    case "inventory":
      out = await core.inventory_summary({ refresh: rest.includes("--refresh") });
      break;
    case "calc-catalog":
      out = await core.calculator_catalog({
        city: flag("city"),
        refresh: rest.includes("--refresh"),
      });
      break;
    case "packages":
      out = await core.packages_search({
        gateway: flag("gateway"),
        airline: flag("airline"),
        dateFrom: flag("from"),
        dateTo: flag("to"),
        minDays: numFlag("min-days"),
        maxDays: numFlag("max-days"),
        maxBudgetPkr: numFlag("max-budget"),
        maxMakkahDistanceMeters: numFlag("max-distance"),
        excludeShuttle: rest.includes("--walking-only"),
        markupPkr: numFlag("markup"),
        groupByFlight: rest.includes("--group-by-flight"),
        limit: numFlag("limit") ?? 10,
        refresh: rest.includes("--refresh"),
      });
      break;
    case "tickets":
      out = await core.group_tickets_search({
        category: flag("category") ?? "ALL",
        origin: flag("origin"),
        destination: flag("destination"),
        airline: flag("airline"),
        minSeats: numFlag("seats"),
        minBaggageKg: numFlag("min-baggage"),
        ownGroupsOnly: rest.includes("--own-only"),
        maxPricePkr: numFlag("max-price"),
        limit: numFlag("limit") ?? 15,
        refresh: rest.includes("--refresh"),
      });
      break;
    case "umrah-calc":
      out = await core.umrah_calculator({
        adults: numFlag("adults") ?? 1,
        makkahNights: numFlag("makkah-nights") ?? 7,
        madinahNights: numFlag("madinah-nights") ?? 7,
        roomMode: flag("room-mode") === "separate" ? "separate" : "sharing",
        makkahHotelQuery: flag("makkah-hotel"),
        madinahHotelQuery: flag("madinah-hotel"),
        vehicleType: flag("vehicle"),
        markupPkr: numFlag("markup"),
      });
      break;
    case "tour-calc":
      out = await core.tour_calculator({
        country: flag("country") ?? "DUBAI",
        visaDurationDays: numFlag("visa-days"),
        adults: numFlag("adults") ?? 1,
        nights: numFlag("nights") ?? 0,
      });
      break;
    case "vs-diy":
      out = await core.package_vs_diy({
        gateway: flag("gateway"),
        makkahNights: numFlag("makkah-nights") ?? 10,
        madinahNights: numFlag("madinah-nights") ?? 10,
        adults: numFlag("adults") ?? 1,
        roomType: (flag("room-type") as "sharing" | "quad" | "triple" | "double" | undefined) ?? "sharing",
      });
      break;
    case "bookings":
      out = await core.bookings_list({
        scope: (flag("scope") as BookingScope | undefined) ?? "all",
        status: (flag("status") as BookingStatusFilter | undefined) ?? "all",
      });
      break;
    case "quote":
      out = await core.format_quote({
        packageIds: flag("packages")?.split(",").filter(Boolean),
        ticketIds: flag("tickets")?.split(",").filter(Boolean),
        pilgrimName: flag("name"),
        markupPkr: numFlag("markup"),
      });
      break;
    case "export":
      out = await core.export_alramlah({
        packageIds: flag("packages")?.split(",").filter(Boolean) ?? [],
        markupPkr: numFlag("markup"),
        saveToFile: rest.includes("--save"),
      });
      break;
    default:
      throw new Error(
        `Unknown CLI command "${cmd}". Supported: status | inventory | calc-catalog | packages | tickets | umrah-calc | tour-calc | vs-diy | bookings | quote | export`,
      );
  }
  process.stderr.write(`${JSON.stringify(out, null, 2)}\n`);
}

await main();
process.exit(0);
