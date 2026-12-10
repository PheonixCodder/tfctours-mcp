import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HOME_DIR } from "./platform.js";

export interface AutoLoginCredentials {
  email: string;
  password: string;
}

export function credentialsFilePath(): string {
  return process.env.TFC_MCP_CREDENTIALS_FILE ?? join(HOME_DIR, ".env");
}

export function parseDotEnv(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

/**
 * Loads optional TFC portal credentials strictly from outside the Git repository (~/.tfctours-mcp/.env).
 * Never exposes secret values in status responses, fixtures, or logs (CONST-SEC-02).
 */
export function loadAutoLoginCredentials(
  customFile?: string,
): AutoLoginCredentials | null {
  const target = customFile ?? credentialsFilePath();
  if (!existsSync(target)) return null;
  const parsed = parseDotEnv(readFileSync(target, "utf8"));
  const email = parsed.TFC_EMAIL?.trim() ?? "";
  const password = parsed.TFC_PASSWORD?.trim() ?? "";
  if (!email || !password) return null;
  return { email, password };
}

export function hasAutoLoginCredentials(customFile?: string): boolean {
  return loadAutoLoginCredentials(customFile) !== null;
}

export const DEFAULT_ALRAMLAH_SYNC_URL = "http://localhost:3000/api/admin/vendor-sync";

export interface AlRamlahSyncConfig {
  syncUrl: string;
  token: string | null;
  tokenSource: "env" | "vault" | "none";
}

/**
 * Loads Al Ramlah Travels vendor-sync endpoint URL and Bearer token from process.env
 * or external ~/.tfctours-mcp/.env (outside Git per CONST-SEC-02).
 */
export function loadAlRamlahSyncConfig(customFile?: string): AlRamlahSyncConfig {
  const target = customFile ?? credentialsFilePath();
  const fileEnv = existsSync(target) ? parseDotEnv(readFileSync(target, "utf8")) : {};

  const envUrl = process.env.ALRAMLAH_SYNC_URL?.trim() ?? "";
  const fileUrl = fileEnv.ALRAMLAH_SYNC_URL?.trim() ?? "";
  const syncUrl = envUrl || fileUrl || DEFAULT_ALRAMLAH_SYNC_URL;

  const envToken = process.env.ALRAMLAH_SYNC_TOKEN?.trim() ?? "";
  const fileToken = fileEnv.ALRAMLAH_SYNC_TOKEN?.trim() ?? "";
  const token = envToken || fileToken || null;
  const tokenSource: AlRamlahSyncConfig["tokenSource"] = envToken
    ? "env"
    : fileToken
      ? "vault"
      : "none";

  return { syncUrl, token, tokenSource };
}
