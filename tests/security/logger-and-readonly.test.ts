import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { validateAlRamlahSyncUrl } from "../../src/formatters/alramlah-studio.js";
import { formatLogLine, redactSecrets } from "../../src/logger.js";
import { isAllowedReadOnlyApiPath } from "../../src/site/api.js";
import { assertReadOnlyUrl, isAllowedReadOnlyUrl } from "../../src/site/selectors.js";

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("Logger PII Redaction & Read-Only Guard (CONST-SEC-01, CONST-SEC-02, CONST-SEC-04)", () => {
  it("covers: AC-4 — scrubs passwords, emails, tokens, and session cookies from log output", () => {
    const line = formatLogLine("info", "login check", {
      email: "consultant@alramlahtravels.com",
      password: "UltraSecretPassword123",
      header: "x-tfc-token=abcdef123456",
      cookie: "laravel_session=xyz987token",
    });
    expect(line).not.toContain("consultant@alramlahtravels.com");
    expect(line).not.toContain("UltraSecretPassword123");
    expect(line).not.toContain("abcdef123456");
    expect(line).not.toContain("xyz987token");
    expect(redactSecrets("Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456")).not.toContain("eyJ");

    const syncLog = formatLogLine("info", "vendor sync headers", {
      authorization: "Bearer alramlah_secret_sync_token_999",
      envLine: "ALRAMLAH_SYNC_TOKEN=raw_sync_secret_888",
    });
    expect(syncLog).not.toContain("alramlah_secret_sync_token_999");
    expect(syncLog).not.toContain("raw_sync_secret_888");
  });

  it("covers: AC-4 — enforces CONST-SEC-01 read-only route allowlist (blocks Finance & mutating endpoints)", () => {
    expect(isAllowedReadOnlyUrl("https://groups.tfctours.com/dashboard")).toBe(true);
    expect(isAllowedReadOnlyUrl("https://groups.tfctours.com/umrah/packages")).toBe(true);
    expect(isAllowedReadOnlyUrl("https://groups.tfctours.com/finance/ledger")).toBe(false);
    expect(isAllowedReadOnlyUrl("https://groups.tfctours.com/bookings/cancel")).toBe(false);
    expect(isAllowedReadOnlyUrl("https://groups.tfctours.com/auth/logout")).toBe(false);
    expect(() => assertReadOnlyUrl("https://groups.tfctours.com/finance")).toThrow(/CONST-SEC-01/);
    expect(() => validateAlRamlahSyncUrl("https://groups.tfctours.com/api/bookings/create")).toThrow(/CONST-SEC-01/);
    expect(() => validateAlRamlahSyncUrl("https://tfctours.com/api/admin/vendor-sync")).toThrow(/CONST-SEC-01/);
    expect(isAllowedReadOnlyApiPath("/api/umrahpackages/")).toBe(true);
    expect(isAllowedReadOnlyApiPath("/api/sector/getUnifiedGroups")).toBe(true);
    expect(isAllowedReadOnlyApiPath("/api/bookings/create")).toBe(false);
    expect(isAllowedReadOnlyApiPath("/api/bookings/cancel")).toBe(false);
    expect(isAllowedReadOnlyApiPath("/api/payment/deposit")).toBe(false);
  });

  it("covers: AC-4 — verifies zero console.log or process.stdout writes in src/ and zero mutating HTTP methods in src/site/", () => {
    const srcFiles = walkTsFiles(resolve("src"));
    for (const file of srcFiles) {
      const text = readFileSync(file, "utf8");
      expect(text, `${file} must never call console.log`).not.toMatch(/\bconsole\.log\s*\(/);
      expect(text, `${file} must never write to process.stdout`).not.toMatch(/process\.stdout\.write\s*\(/);
    }
    const siteFiles = walkTsFiles(resolve("src/site"));
    for (const file of siteFiles) {
      const text = readFileSync(file, "utf8");
      expect(text, `${file} must never send mutating HTTP methods`).not.toMatch(
        /method\s*:\s*["'`](POST|PUT|DELETE|PATCH)["'`]/i,
      );
    }
  });
});
