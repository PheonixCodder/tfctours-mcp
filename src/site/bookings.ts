import { TFC_BASE_URL } from "../chrome.js";
import { formatPktTimestamp } from "../platform.js";
import { tfcApiGetJson } from "./api.js";

export type BookingScope =
  | "all"
  | "flights"
  | "groups"
  | "umrah"
  | "umrah_calculator"
  | "tour_calculator";

export type BookingStatusFilter = "all" | "on hold" | "confirmed" | "cancelled";

export async function listReadOnlyBookings(input: {
  scope?: BookingScope;
  status?: BookingStatusFilter;
}) {
  const scope = input.scope ?? "all";
  const status = input.status ?? "all";
  const statusParam = status === "all" ? "" : `&status=${encodeURIComponent(status)}`;

  const [counts, flights, groups, umrah, umrahCalc, tourCalc] = await Promise.all([
    tfcApiGetJson<{ data?: Record<string, unknown> }>("/api/bookings/my-counts").catch(() => ({ data: {} })),
    scope === "all" || scope === "flights"
      ? tfcApiGetJson<{ data?: unknown[] }>(`/api/flight-search/bookings?limit=1000${statusParam}`).catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
    scope === "all" || scope === "groups"
      ? tfcApiGetJson<{ data?: unknown[] }>(`/api/bookings?limit=1000${statusParam}`).catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
    scope === "all" || scope === "umrah"
      ? tfcApiGetJson<{ data?: unknown[] }>("/api/umrah-bookings/my-bookings").catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
    scope === "all" || scope === "umrah_calculator"
      ? tfcApiGetJson<{ data?: unknown[] }>("/api/umrah-calculator/user").catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
    scope === "all" || scope === "tour_calculator"
      ? tfcApiGetJson<{ data?: unknown[] }>("/api/tour-calculator/user").catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
  ]);

  return {
    sourceUrl: `${TFC_BASE_URL}/dashboard/my-bookings`,
    fetchedAtPkt: formatPktTimestamp(),
    readOnly: true,
    counts: counts.data ?? {},
    flightBookings: flights.data ?? [],
    groupBookings: groups.data ?? [],
    umrahBookings: umrah.data ?? [],
    umrahCalculatorBookings: umrahCalc.data ?? [],
    tourCalculatorBookings: tourCalc.data ?? [],
  };
}
