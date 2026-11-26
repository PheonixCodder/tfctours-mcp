import type { Response } from "playwright-core";
import { TFC_BASE_URL, getTfcPage, withBrowserPageLock } from "../chrome.js";
import { normalizeAirportCode } from "../domain/aliases.js";
import { applyAlRamlahMarkup, type MarkupOptions } from "../domain/pricing.js";
import { formatPktTimestamp } from "../platform.js";
import { ensureAuthenticated } from "./session.js";

export interface LiveFlightSearchInput {
  tripType?: "one_way" | "round_trip";
  origin: string;
  destination: string;
  departureDate: string;
  returnDate?: string;
  directOnly?: boolean;
  adults?: number;
  cabin?: "Economy" | "Business" | "First";
  markupPkr?: number;
  markupPercent?: number;
  limit?: number;
}

export interface LiveFlightOffer {
  airline: string;
  flightNumbers: string[];
  origin: string;
  destination: string;
  departureTime: string | null;
  arrivalTime: string | null;
  stops: number | null;
  netPkr: number | null;
  retailPkr: number | null;
  source: string;
}

/**
 * Strictly read-only Live Flight Search (LCC/GDS/NDC) on /dashboard/flights (Spec 0005, CONST-SEC-01).
 * Never clicks any Select/Book/Hold button — only submits the search query and passively reads results.
 */
export async function searchLiveFlights(input: LiveFlightSearchInput) {
  const origin = normalizeAirportCode(input.origin);
  const destination = normalizeAirportCode(input.destination);
  const markup: MarkupOptions = {
    markupPkr: input.markupPkr,
    markupPercent: input.markupPercent,
  };

  return withBrowserPageLock(async () => {
    const page = await getTfcPage(`${TFC_BASE_URL}/dashboard/flights`);
    if (!page.url().includes("/dashboard/flights")) {
      await page.goto(`${TFC_BASE_URL}/dashboard/flights`, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
    }

    const auth = await ensureAuthenticated(page);
    if (!auth.signedIn) {
      throw new Error(
        auth.hint ?? "Not signed in to groups.tfctours.com. Run `npm run login` first.",
      );
    }

    const capturedPayloads: unknown[] = [];
    const onResponse = async (res: Response): Promise<void> => {
      try {
        if (!/flight-search|flights\/search|ndc|gds|search-flights/i.test(res.url())) return;
        const ct = res.headers()["content-type"] ?? "";
        if (!/json/i.test(ct)) return;
        const text = await res.text().catch(() => "");
        if (text) capturedPayloads.push(JSON.parse(text));
      } catch {
        // Ignore non-JSON responses
      }
    };

    page.on("response", (r) => {
      void onResponse(r);
    });

    try {
      if (input.tripType === "round_trip") {
        await page
          .getByRole("button", { name: /Round Trip/i })
          .first()
          .click({ timeout: 3_000 })
          .catch(() => undefined);
      } else {
        await page
          .getByRole("button", { name: /One Way/i })
          .first()
          .click({ timeout: 3_000 })
          .catch(() => undefined);
      }

      const fromInput = page.locator('input[placeholder*="Origin" i]').first();
      const toInput = page.locator('input[placeholder*="Destination" i]').first();

      if (await fromInput.isVisible().catch(() => false)) {
        await fromInput.fill(origin);
        await page.waitForTimeout(600);
        await page.keyboard.press("ArrowDown").catch(() => undefined);
        await page.keyboard.press("Enter").catch(() => undefined);
      }

      if (await toInput.isVisible().catch(() => false)) {
        await toInput.fill(destination);
        await page.waitForTimeout(600);
        await page.keyboard.press("ArrowDown").catch(() => undefined);
        await page.keyboard.press("Enter").catch(() => undefined);
      }

      if (input.directOnly) {
        const cb = page.locator('input[type="checkbox"]').first();
        if ((await cb.isVisible().catch(() => false)) && !(await cb.isChecked().catch(() => false))) {
          await cb.check().catch(() => undefined);
        }
      }

      const searchBtn = page.getByRole("button", { name: /Search Flights/i }).first();
      if (await searchBtn.isVisible().catch(() => false)) {
        await searchBtn.click({ timeout: 5_000 });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
        await page.waitForTimeout(2_500);
      }
    } finally {
      page.removeAllListeners("response");
    }

    const domOffers = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('[class*="flight"], [class*="card"], tr')];
      const out: { text: string }[] = [];
      for (const el of cards) {
        const text = (el as HTMLElement).innerText?.replace(/\s+/g, " ").trim() ?? "";
        if (text.length >= 25 && /PKR|Rs\.?/i.test(text) && /\d{2}:\d{2}/.test(text)) {
          out.push({ text: text.slice(0, 300) });
        }
      }
      return out.slice(0, 40);
    });

    const offers: LiveFlightOffer[] = domOffers.map((row) => {
      const priceMatch = row.text.match(/(?:PKR|Rs\.?)\s*([\d,]+)/i);
      const rawPrice = priceMatch?.[1] ? Number(priceMatch[1].replace(/,/g, "")) : null;
      const priced = applyAlRamlahMarkup(rawPrice, markup);
      const times = row.text.match(/\b\d{2}:\d{2}\b/g) ?? [];
      const flNums = row.text.match(/\b[A-Z0-9]{2}\s?-?\d{2,4}\b/g) ?? [];
      return {
        airline: flNums[0]?.slice(0, 2) ?? "Live Carrier",
        flightNumbers: flNums.slice(0, 4),
        origin,
        destination,
        departureTime: times[0] ?? null,
        arrivalTime: times[1] ?? null,
        stops: /non-?stop|direct/i.test(row.text) ? 0 : /1\s*stop/i.test(row.text) ? 1 : null,
        netPkr: priced.tfcNetPkr,
        retailPkr: priced.retailPkr,
        source: "live-flight-search",
      };
    });

    const limit = input.limit ?? 20;
    return {
      sourceUrl: `${TFC_BASE_URL}/dashboard/flights`,
      fetchedAtPkt: formatPktTimestamp(),
      cacheHit: false,
      cacheAgeSeconds: 0,
      query: {
        tripType: input.tripType ?? "one_way",
        origin,
        destination,
        departureDate: input.departureDate,
        returnDate: input.returnDate ?? null,
        directOnly: input.directOnly ?? false,
      },
      apiResponsesCaptured: capturedPayloads.length,
      totalMatched: offers.length,
      results: offers.slice(0, limit),
    };
  });
}
