/**
 * PII, 2FA & Credential-Redacting Structured Stderr Logger (CONST-SEC-02, CONST-SEC-04).
 * Never writes to process.stdout because stdout belongs exclusively to MCP JSON-RPC.
 */

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=:-]+/gi, "Bearer [REDACTED]"],
  [
    /(?:sessionid|session_id|connect\.sid|laravel_session|tfc_session|access_token|refresh_token|csrf_token|xsrf-token)\s*=\s*[A-Za-z0-9._~+/-]+/gi,
    "session=[REDACTED]",
  ],
  [
    /((?:password|passwd|pwd|secret|alramlah_sync_token|sync_token|token|totp|otp|x-tfc-token|authorization|cookie|set-cookie)["']?\s*[:=]\s*["']?)([^"'\s,&;}]+)/gi,
    "$1[REDACTED]",
  ],
  [
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    "[REDACTED_EMAIL]",
  ],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_JWT]"],
];

export function redactSecrets(input: string, extraSecrets: string[] = []): string {
  const combinedSecrets = [
    ...extraSecrets,
    ...(process.env.ALRAMLAH_SYNC_TOKEN ? [process.env.ALRAMLAH_SYNC_TOKEN] : []),
    ...(process.env.TFC_PASSWORD ? [process.env.TFC_PASSWORD] : []),
  ];
  let out = input;
  for (const secret of combinedSecrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 3) {
      out = out.split(trimmed).join("[REDACTED]");
    }
  }
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export function formatLogLine(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>,
  extraSecrets: string[] = [],
): string {
  const payload = {
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...(meta ? { meta } : {}),
  };
  return redactSecrets(JSON.stringify(payload), extraSecrets);
}

export const logger = {
  debug(message: string, meta?: Record<string, unknown>): void {
    if (process.env.TFC_MCP_DEBUG === "1") {
      process.stderr.write(`${formatLogLine("debug", message, meta)}\n`);
    }
  },
  info(message: string, meta?: Record<string, unknown>): void {
    process.stderr.write(`${formatLogLine("info", message, meta)}\n`);
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    process.stderr.write(`${formatLogLine("warn", message, meta)}\n`);
  },
  error(message: string, meta?: Record<string, unknown>): void {
    process.stderr.write(`${formatLogLine("error", message, meta)}\n`);
  },
};
