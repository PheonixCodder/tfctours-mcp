import { TFC_BASE_URL } from "../chrome.js";
import { formatPktTimestamp } from "../platform.js";
import { tfcApiGetJson } from "./api.js";
import { TfcCooldownError } from "./pacing.js";

export type BookingScope =
  | "all"
  | "flights"
  | "groups"
  | "umrah"
  | "umrah_calculator"
  | "tour_calculator";

export type BookingStatusFilter = "all" | "on hold" | "confirmed" | "cancelled";

async function safeBookingFetch<T>(
  apiPath: string,
  fallback: T,
): Promise<T> {
  try {
    return await tfcApiGetJson<T>(apiPath);
  } catch (err: unknown) {
    if (err instanceof TfcCooldownError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    if (
      /not signed in|unauthoriz|\bHTTP 401\b|\b401\b/i.test(message)
    ) {
      throw err;
    }
    return fallback;
  }
}

export async function listReadOnlyBookings(input: {
  scope?: BookingScope;
  status?: BookingStatusFilter;
}) {
  const scope = input.scope ?? "all";
  const status = input.status ?? "all";
  const statusParam = status === "all" ? "" : `&status=${encodeURIComponent(status)}`;

  const counts = await safeBookingFetch<{ data?: Record<string, unknown> }>(
    "/api/bookings/my-counts",
    { data: {} },
  );
  const flights =
    scope === "all" || scope === "flights"
      ? await safeBookingFetch<{ data?: unknown[] }>(
          `/api/flight-search/bookings?limit=1000${statusParam}`,
          { data: [] },
        )
      : { data: [] };
  const groups =
    scope === "all" || scope === "groups"
      ? await safeBookingFetch<{ data?: unknown[] }>(
          `/api/bookings?limit=1000${statusParam}`,
          { data: [] },
        )
      : { data: [] };
  const umrah =
    scope === "all" || scope === "umrah"
      ? await safeBookingFetch<{ data?: unknown[] }>(
          "/api/umrah-bookings/my-bookings",
          { data: [] },
        )
      : { data: [] };
  const umrahCalc =
    scope === "all" || scope === "umrah_calculator"
      ? await safeBookingFetch<{ data?: unknown[] }>(
          "/api/umrah-calculator/user",
          { data: [] },
        )
      : { data: [] };
  const tourCalc =
    scope === "all" || scope === "tour_calculator"
      ? await safeBookingFetch<{ data?: unknown[] }>(
          "/api/tour-calculator/user",
          { data: [] },
        )
      : { data: [] };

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
