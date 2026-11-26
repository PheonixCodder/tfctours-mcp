import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  hasAutoLoginCredentials,
  loadAutoLoginCredentials,
  parseDotEnv,
} from "../../src/auth-vault.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("External Auth Vault (Spec 0002, CONST-SEC-02)", () => {
  it("covers: AC-1 — parses quoted/unquoted .env lines and ignores comments", () => {
    const parsed = parseDotEnv(
      [
        "# TFC credentials",
        'TFC_EMAIL="agent@example.com"',
        "TFC_PASSWORD='super-secret-value'",
        "",
      ].join("\n"),
    );
    expect(parsed.TFC_EMAIL).toBe("agent@example.com");
    expect(parsed.TFC_PASSWORD).toBe("super-secret-value");
  });

  it("covers: AC-1 — loads credentials strictly from external file and returns null when absent or incomplete", () => {
    const tmp = mkdtempSync(join(tmpdir(), "tfc-vault-"));
    tempDirs.push(tmp);
    const envPath = join(tmp, ".env");

    expect(hasAutoLoginCredentials(envPath)).toBe(false);
    expect(loadAutoLoginCredentials(envPath)).toBeNull();

    writeFileSync(envPath, "TFC_EMAIL=agent@example.com\n", "utf8");
    expect(loadAutoLoginCredentials(envPath)).toBeNull();

    writeFileSync(
      envPath,
      "TFC_EMAIL=agent@example.com\nTFC_PASSWORD=my-pass-123\n",
      "utf8",
    );
    expect(hasAutoLoginCredentials(envPath)).toBe(true);
    expect(loadAutoLoginCredentials(envPath)).toEqual({
      email: "agent@example.com",
      password: "my-pass-123",
    });
  });
});
