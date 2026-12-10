import type { Page, Response } from "playwright-core";
import { TFC_BASE_URL, getTfcPage, withBrowserPageLock } from "../chrome.js";
import { normalizeAirportCode } from "../domain/aliases.js";
import { applyAlRamlahMarkup, type MarkupOptions } from "../domain/pricing.js";
import { formatPktTimestamp, isValidIsoCalendarDate } from "../platform.js";
import {
  TfcCooldownError,
  assertTfcCircuitClosed,
  detectTfcChallengeBody,
  isTfcCircuitBreakerStatus,
  tripTfcCircuitBreaker,
  waitForTfcPacingSlot,
} from "./pacing.js";
import { assertReadOnlyUrl } from "./selectors.js";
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

async function selectFlightAirportField(
  page: Page,
  fieldIndex: number,
  code: string,
  legacyPlaceholderPattern: string,
): Promise<void> {
  const fieldButton = page
    .locator(".flight-airport-field .flight-field-button")
    .nth(fieldIndex);
  if (await fieldButton.isVisible().catch(() => false)) {
    await fieldButton.click({ timeout: 3_000 });
    const searchInput = page
      .locator(".airport-dropdown .airport-search input")
      .first();
    if (await searchInput.isVisible().catch(() => false)) {
      await searchInput.fill(code);
      await page.waitForTimeout(450);
      const firstOption = page.locator(".airport-dropdown > button").first();
      if (await firstOption.isVisible().catch(() => false)) {
        await firstOption.click({ timeout: 3_000 });
        return;
      }
      await page.keyboard.press("ArrowDown").catch(() => undefined);
      await page.keyboard.press("Enter").catch(() => undefined);
      return;
    }
  }

  const legacyInput = page
    .locator(`input[placeholder*="${legacyPlaceholderPattern}" i]`)
    .first();
  if (await legacyInput.isVisible().catch(() => false)) {
    await legacyInput.fill(code);
    await page.waitForTimeout(600);
    await page.keyboard.press("ArrowDown").catch(() => undefined);
    await page.keyboard.press("Enter").catch(() => undefined);
  }
}

async function selectReactDatePicker(
  page: Page,
  buttonIndex: number,
  isoDate: string,
): Promise<void> {
  if (!isValidIsoCalendarDate(isoDate)) return;
  const pickerBtn = page.locator(".date-field .date-picker-button").nth(buttonIndex);
  if (!(await pickerBtn.isVisible().catch(() => false))) return;

  await pickerBtn.click({ timeout: 3_000 });
  const [yearStr, monthStr, dayStr] = isoDate.split("-");
  const targetYear = String(Number(yearStr));
  const targetMonthIndex = String(Number(monthStr) - 1);
  const targetDay = String(Number(dayStr));

  const yearSelect = page.locator(".react-datepicker__year-select").first();
  if (await yearSelect.isVisible().catch(() => false)) {
    await yearSelect.selectOption(targetYear).catch(() => undefined);
  }
  const monthSelect = page.locator(".react-datepicker__month-select").first();
  if (await monthSelect.isVisible().catch(() => false)) {
    await monthSelect.selectOption(targetMonthIndex).catch(() => undefined);
  }

  const dayCell = page
    .locator(
      '.react-datepicker__day:not(.react-datepicker__day--outside-month):not(.react-datepicker__day--disabled)',
    )
    .filter({ hasText: new RegExp(`^${targetDay}$`) })
    .first();
  if (await dayCell.isVisible().catch(() => false)) {
    await dayCell.click({ timeout: 3_000 }).catch(() => undefined);
  }
}

async function selectPassengersCount(page: Page, adults: number): Promise<void> {
  if (adults <= 1) return;
  const trigger = page.locator("button.passenger-trigger").first();
  if (!(await trigger.isVisible().catch(() => false))) return;
  await trigger.click({ timeout: 3_000 });
  const modal = page.locator(".selector-modal").first();
  if (await modal.isVisible().catch(() => false)) {
    const plusBtn = modal
      .locator(".traveler-step button, button[aria-label*='increase' i], button:has-text('+')")
      .first();
    for (let i = 1; i < adults; i++) {
      await plusBtn.click({ timeout: 1_500 }).catch(() => undefined);
    }
    const doneBtn = modal.locator(".selector-done, button:has-text('Done')").first();
    if (await doneBtn.isVisible().catch(() => false)) {
      await doneBtn.click({ timeout: 2_000 }).catch(() => undefined);
    } else {
      await trigger.click({ timeout: 2_000 }).catch(() => undefined);
    }
  }
}

async function selectCabinClass(
  page: Page,
  cabin?: "Economy" | "Business" | "First",
): Promise<void> {
  if (!cabin || cabin === "Economy") return;
  const trigger = page.locator("button.flight-select").first();
  if (!(await trigger.isVisible().catch(() => false))) return;
  await trigger.click({ timeout: 3_000 });
  const option = page
    .locator(".cabin-modal button, .cabin-option, [role='option']")
    .filter({ hasText: new RegExp(`\\b${cabin}\\b`, "i") })
    .first();
  if (await option.isVisible().catch(() => false)) {
    await option.click({ timeout: 2_000 }).catch(() => undefined);
  }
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
  const flightsUrl = `${TFC_BASE_URL}/dashboard/flights`;
  assertReadOnlyUrl(flightsUrl);

  return withBrowserPageLock(async () => {
    assertTfcCircuitClosed();
    const page = await getTfcPage(flightsUrl);
    if (!page.url().includes("/dashboard/flights")) {
      await waitForTfcPacingSlot();
      const resp = await page.goto(flightsUrl, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      if (resp && isTfcCircuitBreakerStatus(resp.status())) {
        const state = tripTfcCircuitBreaker({
          status: resp.status(),
          reason: `TFC flight search page returned HTTP ${resp.status()}`,
        });
        throw new TfcCooldownError({
          status: state.status,
          reason: state.reason,
          cooldownUntilIso: state.cooldownUntilIso,
        });
      }
      const html = await page.content().catch(() => "");
      const challenge = detectTfcChallengeBody(
        html,
        resp?.headers()["content-type"] ?? null,
        resp?.headers()["cf-mitigated"] ?? null,
      );
      if (challenge) {
        const state = tripTfcCircuitBreaker({
          status: "challenge",
          reason: `TFC flight search page: ${challenge}`,
        });
        throw new TfcCooldownError({
          status: state.status,
          reason: state.reason,
          cooldownUntilIso: state.cooldownUntilIso,
        });
      }
    }

    const auth = await ensureAuthenticated(page);
    if (!auth.signedIn) {
      assertTfcCircuitClosed();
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
    const responseListener = (r: Response): void => {
      void onResponse(r);
    };

    page.on("response", responseListener);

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

      await selectFlightAirportField(page, 0, origin, "Origin");
      await selectFlightAirportField(page, 1, destination, "Destination");
      await selectReactDatePicker(page, 0, input.departureDate);
      if (input.tripType === "round_trip" && input.returnDate) {
        await selectReactDatePicker(page, 1, input.returnDate);
      }
      if (input.adults !== undefined) {
        await selectPassengersCount(page, input.adults);
      }
      await selectCabinClass(page, input.cabin);

      if (input.directOnly) {
        const cb = page
          .locator('label.direct-flights input[type="checkbox"], input[type="checkbox"]')
          .first();
        if ((await cb.isVisible().catch(() => false)) && !(await cb.isChecked().catch(() => false))) {
          await cb.check().catch(() => undefined);
        }
      }

      const searchBtn = page
        .locator("button.search-flights")
        .or(page.getByRole("button", { name: /Search Flights/i }))
        .first();
      if (await searchBtn.isVisible().catch(() => false)) {
        await searchBtn.click({ timeout: 5_000 });
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
        await page.waitForTimeout(2_500);
      }
    } finally {
      page.off("response", responseListener);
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
