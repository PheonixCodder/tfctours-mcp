#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { LocalCore, shapes, type Core } from "./core.js";
import { logger } from "./logger.js";
import { TaskTracker } from "./patience.js";
import { TFC_PLAYBOOK } from "./playbook.js";
import { RemoteCore } from "./remote.js";
import { startCoordinatorServer } from "./server.js";

const local = new LocalCore();
const coordinator = await startCoordinatorServer(local);
if (coordinator.role === "none") {
  throw new Error(
    `Coordinator port ${coordinator.port} is occupied by a non-tfctours or unresponsive listener (role: "none").`,
  );
}
const core: Core =
  coordinator.role === "client" ? new RemoteCore(coordinator.port) : local;

const shutdownCoordinator = (): void => {
  void coordinator.close().finally(() => {
    process.exit(0);
  });
};
process.once("SIGINT", shutdownCoordinator);
process.once("SIGTERM", shutdownCoordinator);

const patienceMs = Number(process.env.TFC_MCP_PATIENCE_MS ?? 45_000);
const tracker = new TaskTracker(patienceMs);

const server = new McpServer({ name: "tfctours-mcp", version: "0.1.0" });

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

async function reply(
  work: Promise<unknown>,
  extra: Record<string, unknown> = {},
): Promise<ToolResult> {
  try {
    const data = await work;
    const body =
      data && typeof data === "object" && !Array.isArray(data)
        ? { ...(data as Record<string, unknown>), ...extra }
        : data;
    return {
      content: [{ type: "text", text: JSON.stringify(body, null, 2) }],
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("MCP tool call failed", { message });
    return {
      content: [{ type: "text", text: JSON.stringify({ error: message }, null, 2) }],
      isError: true,
    };
  }
}

server.registerResource(
  "tfc-playbook",
  "tfc://playbook",
  {
    title: "tfctours-mcp Operational Playbook",
    description:
      "Read-only safety rules, login instructions, and workflow guide for groups.tfctours.com.",
    mimeType: "text/markdown",
  },
  async () => ({
    contents: [
      {
        uri: "tfc://playbook",
        mimeType: "text/markdown",
        text: TFC_PLAYBOOK,
      },
    ],
  }),
);

server.registerTool(
  "tfc_status",
  {
    title: "TFC Portal Status",
    description:
      "Check the dedicated Chrome CDP (:9336) session for groups.tfctours.com (signed in, dashboard readiness, balance pill, auto-login vault status) and coordinator role.",
    inputSchema: shapes.status,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) =>
    reply(tracker.runPatient("tfc_status", core.status(args)), {
      coordinatorRole: coordinator.role,
      coordinatorPort: coordinator.port,
      slow_calls: tracker.listSummaries(),
    }),
);

server.registerTool(
  "tfc_wait",
  {
    title: "Wait for Slow TFC Tasks",
    description:
      "Poll task_id values returned when a slow TFC portal call answered still_working. Returns within 40s; call again until finished is true.",
    inputSchema: shapes.wait,
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  (args) => reply(tracker.waitForTasks(args.task_ids, args.timeout_seconds)),
);

server.registerTool(
  "tfc_inventory_summary",
  {
    title: "TFC Umrah Inventory Catalog",
    description:
      "Return a 1-call catalog of live Umrah package gateways, airlines, departure dates, durations, and Makkah/Madinah hotels on groups.tfctours.com.",
    inputSchema: shapes.inventory_summary,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_inventory_summary", core.inventory_summary(args))),
);

server.registerTool(
  "tfc_calculator_catalog",
  {
    title: "TFC Calculator Rate Tables Catalog",
    description:
      "List all live TFC calculator hotels (with Sharing vs Separate Room nightly rates), Umrah visa rates, private transport routes & vehicles, and international tour visa countries/durations.",
    inputSchema: shapes.calculator_catalog,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_calculator_catalog", core.calculator_catalog(args))),
);

server.registerTool(
  "tfc_packages_search",
  {
    title: "Search Full Umrah Packages",
    description:
      "Search and rank Full Umrah Packages on groups.tfctours.com by gateway, landing airport, dates, days, airline, room types, Haram distance bands, shuttle exclusion, stars, budget, family party, and Al Ramlah markup.",
    inputSchema: shapes.packages_search,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_packages_search", core.packages_search(args))),
);

server.registerTool(
  "tfc_packages_compare",
  {
    title: "Compare Umrah Packages Side-by-Side",
    description:
      "Compare multiple TFC Umrah packages side by side with optional family pricing and Al Ramlah markup.",
    inputSchema: shapes.packages_compare,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_packages_compare", core.packages_compare(args))),
);

server.registerTool(
  "tfc_package_details",
  {
    title: "Get Umrah Package Details",
    description:
      "Retrieve complete flight legs, Makkah/Madinah hotel stays, transport, visa, and room pricing for one TFC Umrah package.",
    inputSchema: shapes.package_details,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_package_details", core.package_details(args))),
);

server.registerTool(
  "tfc_group_tickets_search",
  {
    title: "Search Group Air Tickets & Umrah Seats",
    description:
      "Search live Group Air Tickets and Umrah Seats across all Destination Group categories (ALL, UMRAH, KSA, UAE, KUWAIT, OMAN, BAHRAIN) with sector, airline, date, seat capacity, and price filters.",
    inputSchema: shapes.group_tickets_search,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_group_tickets_search", core.group_tickets_search(args))),
);

server.registerTool(
  "tfc_flights_search",
  {
    title: "Search Live Flights (LCC/GDS/NDC)",
    description:
      "Run a strictly read-only live flight search on groups.tfctours.com/dashboard/flights (One Way / Round Trip, direct filter, cabin, pax) without clicking Book or Hold.",
    inputSchema: shapes.flights_search,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_flights_search", core.flights_search(args))),
);

server.registerTool(
  "tfc_umrah_calculator",
  {
    title: "Umrah Land Package Calculator (Read-Only)",
    description:
      "Calculate custom Umrah land cost (Visa + Makkah/Madinah hotel rate slabs + optional private transport) using live TFC rate tables without saving or submitting any query.",
    inputSchema: shapes.umrah_calculator,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_umrah_calculator", core.umrah_calculator(args))),
);

server.registerTool(
  "tfc_tour_calculator",
  {
    title: "Tour Package Calculator (Read-Only)",
    description:
      "Calculate custom international tour visa + hotel cost using live TFC tour-visa and hotel rate tables without submitting any booking.",
    inputSchema: shapes.tour_calculator,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_tour_calculator", core.tour_calculator(args))),
);

server.registerTool(
  "tfc_package_vs_diy",
  {
    title: "Compare Full Umrah Package vs DIY Calculator + Ticket",
    description:
      "Compare the cheapest matching Full Umrah Package against building a DIY Umrah via TFC Umrah Calculator + Umrah Group Ticket.",
    inputSchema: shapes.package_vs_diy,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_package_vs_diy", core.package_vs_diy(args))),
);

server.registerTool(
  "tfc_bookings_list",
  {
    title: "List Read-Only Bookings & Queries",
    description:
      "Inspect existing Flight, Group Ticket, Umrah, and Calculator bookings/queries on groups.tfctours.com strictly read-only.",
    inputSchema: shapes.bookings_list,
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => reply(tracker.runPatient("tfc_bookings_list", core.bookings_list(args))),
);

server.registerTool(
  "tfc_format_quote",
  {
    title: "Format Client-Safe Al Ramlah WhatsApp Quote",
    description:
      "Format one or more TFC Umrah packages into a client-safe Al Ramlah Travels WhatsApp quote with 100% wholesale net & supplier branding redaction (CONST-SEC-03).",
    inputSchema: shapes.format_quote,
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  (args) => reply(tracker.runPatient("tfc_format_quote", core.format_quote(args))),
);

server.registerTool(
  "tfc_export_alramlah",
  {
    title: "Export Al Ramlah Vendor Sync v2.1 JSON",
    description:
      "Export TFC Umrah packages (preserving upstreamSource) and optional group tickets across tfc-own/mct/al-haider in al-ramlah-vendor-sync/v2.1 wholesale-net format for Al Ramlah Travels.",
    inputSchema: shapes.export_alramlah,
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  (args) => reply(tracker.runPatient("tfc_export_alramlah", core.export_alramlah(args))),
);

server.registerTool(
  "tfc_push_alramlah",
  {
    title: "Push TFC Inventory to Al Ramlah Travels (v2.1 Sync)",
    description:
      "Build al-ramlah-vendor-sync/v2.1 wholesale-net packages[] + tickets[] and POST to Al Ramlah Travels (/api/admin/vendor-sync) using ALRAMLAH_SYNC_TOKEN. Strictly allowlisted to Al Ramlah endpoints (never tfctours.com).",
    inputSchema: shapes.push_alramlah,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  (args) => reply(tracker.runPatient("tfc_push_alramlah", core.push_alramlah(args))),
);

logger.info("Starting tfctours-mcp stdio server", {
  role: coordinator.role,
  port: coordinator.port,
  tools: 16,
});

await server.connect(new StdioServerTransport());
