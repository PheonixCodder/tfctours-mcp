#!/usr/bin/env node
/**
 * Strictly Read-Only Empirical Portal Discovery for groups.tfctours.com (Spec 0002, CONST-SEC-01, CONST-SEC-02).
 * Crawls non-Finance navigation routes, captures scrubbed DOM summaries and passive JSON/XHR responses
 * into gitignored `tests/fixtures/tfc/raw/`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Page, Response } from "playwright-core";
import {
  TFC_DASHBOARD_URL,
  getTfcPage,
  withBrowserPageLock,
} from "./chrome.js";
import { redactSecrets } from "./logger.js";
import { formatPktTimestamp } from "./platform.js";
import {
  TFC_SELECTORS,
  assertReadOnlyUrl,
  isAllowedReadOnlyUrl,
} from "./site/selectors.js";
import { ensureAuthenticated } from "./site/session.js";

interface CapturedApiCall {
  pageUrl: string;
  method: string;
  url: string;
  status: number;
  contentType: string;
  bodyPreview: string;
  topLevelKeys: string[];
}

interface DiscoveredRouteSummary {
  url: string;
  finalUrl: string;
  title: string;
  headings: string[];
  navLinks: { text: string; href: string }[];
  inputs: { tag: string; type: string; name: string; id: string; placeholder: string; ariaLabel: string }[];
  buttons: string[];
  tableHeaders: string[];
  textPreview: string;
  apiCallsCount: number;
}

const OUT_DIR = resolve("tests/fixtures/tfc/raw");

function slugifyUrl(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const slug = `${u.pathname}${u.search}`
      .replace(/^\/+/, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return slug || "root";
  } catch {
    return "unknown";
  }
}

async function collectLinksOnPage(page: Page): Promise<{ text: string; href: string }[]> {
  return page.evaluate(() => {
    const seen = new Set<string>();
    const out: { text: string; href: string }[] = [];
    for (const a of document.querySelectorAll("a[href]")) {
      const href = (a as HTMLAnchorElement).href;
      const text = ((a as HTMLElement).innerText || a.getAttribute("aria-label") || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!href || seen.has(href)) continue;
      seen.add(href);
      out.push({ text, href });
    }
    return out;
  });
}

async function inspectRoute(
  page: Page,
  targetUrl: string,
  allApiCalls: CapturedApiCall[],
): Promise<DiscoveredRouteSummary> {
  assertReadOnlyUrl(targetUrl);
  const startApiIdx = allApiCalls.length;
  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(1_200);

  const finalUrl = page.url();
  const title = await page.title().catch(() => "");
  const navLinks = await collectLinksOnPage(page);

  const dom = await page.evaluate(() => {
    const headings = [...document.querySelectorAll("h1, h2, h3, h4")]
      .map((el) => (el as HTMLElement).innerText.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 40);

    const inputs = [...document.querySelectorAll("input, select, textarea")]
      .map((el) => {
        const input = el as HTMLInputElement;
        return {
          tag: el.tagName.toLowerCase(),
          type: input.type || "",
          name: input.name || "",
          id: input.id || "",
          placeholder: input.placeholder || "",
          ariaLabel: el.getAttribute("aria-label") || "",
        };
      })
      .slice(0, 60);

    const buttons = [...document.querySelectorAll("button, [role='button'], [role='tab']")]
      .map((el) => ((el as HTMLElement).innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 60);

    const tableHeaders = [...document.querySelectorAll("th")]
      .map((el) => (el as HTMLElement).innerText.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 40);

    const textPreview = (document.body?.innerText ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 2_000);

    return { headings, inputs, buttons, tableHeaders, textPreview };
  });

  const html = await page.content().catch(() => "");
  const slug = slugifyUrl(finalUrl);
  writeFileSync(
    join(OUT_DIR, `page-${slug}.html`),
    redactSecrets(html),
    "utf8",
  );

  return {
    url: targetUrl,
    finalUrl,
    title: redactSecrets(title),
    headings: dom.headings.map((h) => redactSecrets(h)),
    navLinks: navLinks.map((l) => ({
      text: redactSecrets(l.text),
      href: redactSecrets(l.href),
    })),
    inputs: dom.inputs,
    buttons: dom.buttons.map((b) => redactSecrets(b)),
    tableHeaders: dom.tableHeaders.map((h) => redactSecrets(h)),
    textPreview: redactSecrets(dom.textPreview),
    apiCallsCount: allApiCalls.length - startApiIdx,
  };
}

async function runDiscovery(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });

  await withBrowserPageLock(async () => {
    const page = await getTfcPage(TFC_DASHBOARD_URL);
    if (!page.url().includes("/dashboard")) {
      await page.goto(TFC_DASHBOARD_URL, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      await page.waitForTimeout(1_000);
    }

    const auth = await ensureAuthenticated(page);
    if (!auth.signedIn) {
      throw new Error(
        auth.hint ?? "Not signed in to groups.tfctours.com. Run `npm run login` first.",
      );
    }

    const apiCalls: CapturedApiCall[] = [];
    let apiIndex = 0;

    const onResponse = async (res: Response): Promise<void> => {
      try {
        const req = res.request();
        const type = req.resourceType();
        if (type !== "xhr" && type !== "fetch") return;
        const ct = res.headers()["content-type"] ?? "";
        if (!/json|javascript|text\/plain/i.test(ct)) return;
        const rawText = await res.text().catch(() => "");
        if (!rawText) return;

        let topLevelKeys: string[] = [];
        try {
          const parsed: unknown = JSON.parse(rawText);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            topLevelKeys = Object.keys(parsed as Record<string, unknown>).slice(0, 30);
          } else if (Array.isArray(parsed)) {
            topLevelKeys = [`array(len=${parsed.length})`];
          }
        } catch {
          // Non-JSON text payload
        }

        const scrubbed = redactSecrets(rawText);
        const callRecord: CapturedApiCall = {
          pageUrl: page.url(),
          method: req.method(),
          url: redactSecrets(res.url()),
          status: res.status(),
          contentType: ct,
          bodyPreview: scrubbed.slice(0, 1_000),
          topLevelKeys,
        };
        apiCalls.push(callRecord);

        const idx = ++apiIndex;
        writeFileSync(
          join(OUT_DIR, `api-${String(idx).padStart(3, "0")}-${slugifyUrl(res.url()).slice(0, 60)}.json`),
          scrubbed,
          "utf8",
        );
      } catch {
        // Ignore transient response read errors
      }
    };

    page.on("response", (res) => {
      void onResponse(res);
    });

    // 1. Inspect Dashboard & open non-Finance topbar dropdowns to reveal all route URLs
    const summaries: DiscoveredRouteSummary[] = [];
    const dashboardSummary = await inspectRoute(page, TFC_DASHBOARD_URL, apiCalls);
    summaries.push(dashboardSummary);

    const discoveredUrls = new Set<string>();
    for (const l of dashboardSummary.navLinks) {
      if (isAllowedReadOnlyUrl(l.href)) discoveredUrls.add(l.href);
    }

    for (const triggerLabel of TFC_SELECTORS.dashboard.topbarDropdownTriggers) {
      const btn = page
        .locator(`header button:has-text("${triggerLabel}"), nav button:has-text("${triggerLabel}"), header a:has-text("${triggerLabel}")`)
        .first();
      if (await btn.isVisible().catch(() => false)) {
        await btn.click().catch(() => undefined);
        await page.waitForTimeout(500);
        const linksAfterClick = await collectLinksOnPage(page);
        for (const l of linksAfterClick) {
          if (isAllowedReadOnlyUrl(l.href)) discoveredUrls.add(l.href);
        }
        await page.keyboard.press("Escape").catch(() => undefined);
        await page.waitForTimeout(250);
      }
    }

    discoveredUrls.delete(TFC_DASHBOARD_URL);
    discoveredUrls.delete(`${TFC_DASHBOARD_URL}/`);
    for (const u of [...discoveredUrls]) {
      if (/\/auth\/(login|register)|^https:\/\/groups\.tfctours\.com\/?(#.*)?$/i.test(u)) {
        discoveredUrls.delete(u);
      }
    }

    const routeList = [...discoveredUrls].slice(0, 30);
    process.stderr.write(
      `Discovered ${routeList.length} allowed read-only routes on groups.tfctours.com. Inspecting...\n`,
    );

    for (const routeUrl of routeList) {
      try {
        process.stderr.write(`  -> Inspecting ${routeUrl}\n`);
        const summary = await inspectRoute(page, routeUrl, apiCalls);
        summaries.push(summary);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        process.stderr.write(`  !! Skipped ${routeUrl}: ${msg}\n`);
      }
    }

    const report = {
      capturedAtPkt: formatPktTimestamp(),
      portal: "https://groups.tfctours.com",
      routesInspected: summaries.length,
      apiCallsCaptured: apiCalls.length,
      routes: summaries,
      apiCalls,
    };

    const reportPath = join(OUT_DIR, "discovery-report.json");
    writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
    process.stderr.write(
      `Discovery complete: ${summaries.length} routes, ${apiCalls.length} XHR/fetch responses saved to ${reportPath}\n`,
    );
  });
}

await runDiscovery();
process.exit(0);
