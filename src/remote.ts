import { readFileSync } from "node:fs";
import type { Core } from "./core.js";
import { DEFAULT_PORT, TOKEN_FILE } from "./server.js";

export class RemoteCore implements Core {
  constructor(
    private readonly port: number = DEFAULT_PORT,
    private readonly tokenFile: string = TOKEN_FILE,
  ) {}

  private async call(method: keyof Core, args: unknown): Promise<unknown> {
    const token = readFileSync(this.tokenFile, "utf8").trim();
    const res = await fetch(`http://127.0.0.1:${this.port}/api/${method}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tfc-token": token,
      },
      body: JSON.stringify(args ?? {}),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(
        data.error ?? `tfctours-mcp owner process answered ${res.status}`,
      );
    }
    return data;
  }

  status: Core["status"] = (a) => this.call("status", a);
  inventory_summary: Core["inventory_summary"] = (a) => this.call("inventory_summary", a);
  calculator_catalog: Core["calculator_catalog"] = (a) => this.call("calculator_catalog", a);
  packages_search: Core["packages_search"] = (a) => this.call("packages_search", a);
  packages_compare: Core["packages_compare"] = (a) => this.call("packages_compare", a);
  package_details: Core["package_details"] = (a) => this.call("package_details", a);
  group_tickets_search: Core["group_tickets_search"] = (a) => this.call("group_tickets_search", a);
  flights_search: Core["flights_search"] = (a) => this.call("flights_search", a);
  umrah_calculator: Core["umrah_calculator"] = (a) => this.call("umrah_calculator", a);
  tour_calculator: Core["tour_calculator"] = (a) => this.call("tour_calculator", a);
  package_vs_diy: Core["package_vs_diy"] = (a) => this.call("package_vs_diy", a);
  bookings_list: Core["bookings_list"] = (a) => this.call("bookings_list", a);
  format_quote: Core["format_quote"] = (a) => this.call("format_quote", a);
  export_alramlah: Core["export_alramlah"] = (a) => this.call("export_alramlah", a);
}
