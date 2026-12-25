import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { logger, redactSecrets } from "../logger.js";
import { HOME_DIR, atomicWriteFileSync } from "../platform.js";

export const TFC_COOLDOWN_DURATION_MS = 60 * 60 * 1_000;
export const TFC_PACING_MIN_JITTER_MS = 4_000;
export const TFC_PACING_MAX_JITTER_MS = 8_000;
export const TFC_MAX_REQUESTS_PER_MINUTE = 4;
export const TFC_SLIDING_WINDOW_MS = 60_000;

export const TFC_CIRCUIT_BREAKER_STATUSES = new Set<number>([
  429,
  403,
  500,
  502,
  503,
  504,
  520,
  521,
  522,
  523,
  524,
  525,
  526,
  527,
  528,
  529,
  530,
]);

export function defaultTfcCooldownFilePath(): string {
  const home = process.env.TFC_MCP_HOME?.trim() || HOME_DIR;
  return join(home, "cooldown.json");
}

const PersistedCooldownSchema = z.object({
  status: z.union([z.number().int(), z.literal("challenge")]),
  reason: z.string().min(1),
  trippedAtIso: z.string().min(1),
  cooldownUntilIso: z.string().min(1),
});

const PersistedSlotSchema = z.object({
  lastSlotAtMs: z.number().finite(),
  recentTimestampsMs: z.array(z.number().finite()).max(30).optional(),
});

export const TfcCooldownStateSchema = PersistedCooldownSchema.extend({
  active: z.boolean(),
  remainingSeconds: z.number().int().nonnegative(),
});

export type TfcCooldownState = z.infer<typeof TfcCooldownStateSchema>;

export interface TfcPacingOptions {
  cooldownFilePath?: string;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
  nowFn?: () => number;
  minDelayMs?: number;
  maxDelayMs?: number;
  maxRequestsPerMinute?: number;
  enforceJitterInTest?: boolean;
}

export class TfcCooldownError extends Error {
  readonly status: number | "challenge";
  readonly reason: string;
  readonly cooldownUntilIso: string;

  constructor(params: {
    status: number | "challenge";
    reason: string;
    cooldownUntilIso: string;
    message?: string;
  }) {
    super(
      params.message ??
        `TFC portal cooldown active until ${params.cooldownUntilIso} (${String(params.status)}: ${params.reason}). Zero retries performed.`,
    );
    this.name = "TfcCooldownError";
    this.status = params.status;
    this.reason = params.reason;
    this.cooldownUntilIso = params.cooldownUntilIso;
  }
}

export function isTfcCircuitBreakerStatus(status: number): boolean {
  return (
    TFC_CIRCUIT_BREAKER_STATUSES.has(status) ||
    (status >= 520 && status <= 530)
  );
}

export function detectTfcChallengeBody(
  bodyText: string,
  contentType?: string | null,
  cfMitigatedHeader?: string | null,
): string | null {
  if (cfMitigatedHeader && /challenge/i.test(cfMitigatedHeader)) {
    return "Cloudflare cf-mitigated challenge header detected";
  }
  const head = bodyText.slice(0, 16_384);
  if (!head.trim()) return null;

  const trimmed = head.trimStart();
  const isJsonContent =
    Boolean(contentType && /application\/json/i.test(contentType)) &&
    (trimmed.startsWith("{") || trimmed.startsWith("["));
  if (isJsonContent) {
    return null;
  }

  if (
    /just\s+a\s+moment\.\.\.|_cf_chl_opt|\/cdn-cgi\/challenge-platform|\bcf-mitigated\b|checking\s+your\s+browser\s+before\s+accessing|attention\s+required!\s*\|\s*cloudflare/i.test(
      head,
    )
  ) {
    return "Cloudflare or HTML anti-bot challenge detected in response";
  }

  if (
    /<(?:!doctype\s+html|html|head|title)\b/i.test(trimmed) &&
    contentType &&
    /application\/json/i.test(contentType)
  ) {
    return "Unexpected HTML interstitial returned for JSON API endpoint";
  }

  return null;
}

const lastSlotAtByPath = new Map<string, number>();
const recentTimestampsByPath = new Map<string, number[]>();
const pacingTailByPath = new Map<string, Promise<void>>();

function slotFilePathFor(cooldownFilePath: string): string {
  return `${cooldownFilePath}.slot.json`;
}

function readPersistedSlotState(cooldownFilePath: string): {
  lastSlotAtMs: number | undefined;
  recentTimestampsMs: number[];
} {
  const key = resolve(cooldownFilePath);
  const inMemLast = lastSlotAtByPath.get(key);
  const inMemRecent = recentTimestampsByPath.get(key) ?? [];

  const slotPath = slotFilePathFor(cooldownFilePath);
  let diskLast: number | undefined;
  let diskRecent: number[] = [];
  if (existsSync(slotPath)) {
    try {
      const parsed = PersistedSlotSchema.safeParse(
        JSON.parse(readFileSync(slotPath, "utf8")),
      );
      if (parsed.success) {
        diskLast = parsed.data.lastSlotAtMs;
        diskRecent = parsed.data.recentTimestampsMs ?? [];
      }
    } catch {
      // Ignore corrupt slot file
    }
  }

  const lastSlotAtMs =
    inMemLast !== undefined && diskLast !== undefined
      ? Math.max(inMemLast, diskLast)
      : (inMemLast ?? diskLast);
  if (lastSlotAtMs !== undefined) {
    lastSlotAtByPath.set(key, lastSlotAtMs);
  }
  const mergedRecent = Array.from(new Set([...inMemRecent, ...diskRecent])).sort(
    (a, b) => a - b,
  );
  if (mergedRecent.length > 0) {
    recentTimestampsByPath.set(key, mergedRecent.slice(-20));
  }
  return { lastSlotAtMs, recentTimestampsMs: mergedRecent };
}

function writePersistedSlotState(
  cooldownFilePath: string,
  lastSlotAtMs: number,
  recentTimestampsMs: readonly number[],
  persistToDisk: boolean,
): void {
  const key = resolve(cooldownFilePath);
  const pruned = recentTimestampsMs
    .filter((ts) => Number.isFinite(ts) && lastSlotAtMs - ts < TFC_SLIDING_WINDOW_MS)
    .slice(-20);
  lastSlotAtByPath.set(key, lastSlotAtMs);
  recentTimestampsByPath.set(key, pruned);
  if (!persistToDisk) return;
  try {
    atomicWriteFileSync(
      slotFilePathFor(cooldownFilePath),
      JSON.stringify({ lastSlotAtMs, recentTimestampsMs: pruned.slice(-15) }),
      0o600,
    );
  } catch {
    // Non-fatal fallback to in-memory map if slot file cannot be written
  }
}

export function resetTfcPacingState(cooldownFilePath?: string): void {
  if (cooldownFilePath) {
    const key = resolve(cooldownFilePath);
    lastSlotAtByPath.delete(key);
    recentTimestampsByPath.delete(key);
    pacingTailByPath.delete(key);
    try {
      rmSync(slotFilePathFor(cooldownFilePath), { force: true });
    } catch {
      // Ignore cleanup errors
    }
    return;
  }
  for (const key of lastSlotAtByPath.keys()) {
    try {
      rmSync(slotFilePathFor(key), { force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
  lastSlotAtByPath.clear();
  recentTimestampsByPath.clear();
  pacingTailByPath.clear();
}

export function readTfcCooldownState(options?: {
  cooldownFilePath?: string;
  nowFn?: () => number;
}): TfcCooldownState | null {
  const filePath = options?.cooldownFilePath ?? defaultTfcCooldownFilePath();
  if (!existsSync(filePath)) return null;

  let rawText: string;
  try {
    rawText = readFileSync(filePath, "utf8");
  } catch {
    return null;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return null;
  }

  const parsed = PersistedCooldownSchema.safeParse(parsedJson);
  if (!parsed.success) return null;

  const nowMs = (options?.nowFn ?? Date.now)();
  const untilMs = Date.parse(parsed.data.cooldownUntilIso);
  if (!Number.isFinite(untilMs) || untilMs <= nowMs) {
    try {
      rmSync(filePath, { force: true });
    } catch {
      // Ignore cleanup errors on expired cooldown files
    }
    return null;
  }

  const remainingSeconds = Math.max(1, Math.ceil((untilMs - nowMs) / 1_000));
  return TfcCooldownStateSchema.parse({
    active: true,
    status: parsed.data.status,
    reason: parsed.data.reason,
    trippedAtIso: parsed.data.trippedAtIso,
    cooldownUntilIso: parsed.data.cooldownUntilIso,
    remainingSeconds,
  });
}

export function assertTfcCircuitClosed(options?: {
  cooldownFilePath?: string;
  nowFn?: () => number;
}): void {
  const state = readTfcCooldownState(options);
  if (state?.active) {
    throw new TfcCooldownError({
      status: state.status,
      reason: state.reason,
      cooldownUntilIso: state.cooldownUntilIso,
    });
  }
}

export function tripTfcCircuitBreaker(input: {
  status: number | "challenge";
  reason: string;
  cooldownMs?: number;
  cooldownFilePath?: string;
  nowFn?: () => number;
}): TfcCooldownState {
  const filePath = input.cooldownFilePath ?? defaultTfcCooldownFilePath();
  const nowMs = (input.nowFn ?? Date.now)();
  const cooldownMs = Math.max(1_000, input.cooldownMs ?? TFC_COOLDOWN_DURATION_MS);
  const trippedAtIso = new Date(nowMs).toISOString();
  const cooldownUntilIso = new Date(nowMs + cooldownMs).toISOString();
  const safeReason = redactSecrets(input.reason.trim() || "Rate limit or challenge");

  const persisted = PersistedCooldownSchema.parse({
    status: input.status,
    reason: safeReason,
    trippedAtIso,
    cooldownUntilIso,
  });

  atomicWriteFileSync(filePath, JSON.stringify(persisted, null, 2), 0o600);

  logger.warn("TFC circuit breaker tripped (60-minute anti-ban cooldown)", {
    status: persisted.status,
    cooldownUntilIso: persisted.cooldownUntilIso,
    reason: persisted.reason,
  });

  return TfcCooldownStateSchema.parse({
    ...persisted,
    active: true,
    remainingSeconds: Math.ceil(cooldownMs / 1_000),
  });
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

function resolveJitterBounds(options?: TfcPacingOptions): {
  minMs: number;
  maxMs: number;
} {
  const isVitest = Boolean(process.env.VITEST);
  const explicitlyTestingPacing =
    options?.enforceJitterInTest === true ||
    options?.sleepFn !== undefined ||
    options?.minDelayMs !== undefined ||
    options?.maxDelayMs !== undefined;

  if (isVitest && !explicitlyTestingPacing) {
    return { minMs: 0, maxMs: 0 };
  }

  const minMs = Math.max(0, options?.minDelayMs ?? TFC_PACING_MIN_JITTER_MS);
  const maxMs = Math.max(minMs, options?.maxDelayMs ?? TFC_PACING_MAX_JITTER_MS);
  return { minMs, maxMs };
}

/**
 * Enforces strict concurrency=1 pacing and 4,000..8,000ms randomized human jitter
 * between consecutive TFC API GET requests (CONST-SYNC-02 / Spec 0044),
 * persisting slot timestamps across CLI/daemon processes.
 */
export async function waitForTfcPacingSlot(
  options?: TfcPacingOptions,
): Promise<number> {
  const filePath = options?.cooldownFilePath ?? defaultTfcCooldownFilePath();
  const key = resolve(filePath);
  const prevTail = pacingTailByPath.get(key) ?? Promise.resolve();

  let release!: () => void;
  const currentTail = new Promise<void>((resolvePromise) => {
    release = resolvePromise;
  });
  const chained = prevTail.then(() => currentTail);
  pacingTailByPath.set(key, chained);

  await prevTail;
  try {
    assertTfcCircuitClosed({
      cooldownFilePath: filePath,
      nowFn: options?.nowFn,
    });

    const nowFn = options?.nowFn ?? Date.now;
    const sleepFn = options?.sleepFn ?? defaultSleep;
    const randomFn = options?.randomFn ?? Math.random;
    const { minMs, maxMs } = resolveJitterBounds(options);

    const { lastSlotAtMs: lastAt, recentTimestampsMs } =
      readPersistedSlotState(filePath);
    const maxReqPerMin =
      options?.maxRequestsPerMinute ?? TFC_MAX_REQUESTS_PER_MINUTE;
    let waitedMs = 0;
    const currentNow = nowFn();

    if (maxMs > 0) {
      if (lastAt !== undefined && currentNow >= lastAt - 1_000) {
        const clampedRandom = Math.min(0.999_999, Math.max(0, randomFn()));
        const targetSpacingMs =
          minMs + Math.floor(clampedRandom * (maxMs - minMs + 1));
        const elapsedMs = Math.max(0, currentNow - lastAt);
        waitedMs = Math.max(waitedMs, targetSpacingMs - elapsedMs);
      }

      const activeRecent = recentTimestampsMs.filter(
        (ts) =>
          Number.isFinite(ts) &&
          currentNow - ts < TFC_SLIDING_WINDOW_MS &&
          ts <= currentNow + 1_000,
      );
      if (maxReqPerMin > 0 && activeRecent.length >= maxReqPerMin) {
        const oldestRelevant = activeRecent[activeRecent.length - maxReqPerMin];
        if (oldestRelevant !== undefined) {
          waitedMs = Math.max(
            waitedMs,
            oldestRelevant + TFC_SLIDING_WINDOW_MS - currentNow + 250,
          );
        }
      }

      if (waitedMs > 0) {
        await sleepFn(waitedMs);
      }
    }

    const recordedNow = nowFn();
    const nextRecent = [
      ...recentTimestampsMs.filter(
        (ts) =>
          Number.isFinite(ts) && recordedNow - ts < TFC_SLIDING_WINDOW_MS,
      ),
      recordedNow,
    ];
    writePersistedSlotState(
      filePath,
      recordedNow,
      nextRecent,
      maxMs > 0 || !process.env.VITEST,
    );
    return waitedMs;
  } finally {
    release();
    if (pacingTailByPath.get(key) === chained) {
      pacingTailByPath.delete(key);
    }
  }
}
