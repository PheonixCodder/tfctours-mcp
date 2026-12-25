import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { HOME_DIR, chromeExecutable } from "./platform.js";
import {
  TfcCooldownError,
  assertTfcCircuitClosed,
  detectTfcChallengeBody,
  isTfcCircuitBreakerStatus,
  tripTfcCircuitBreaker,
  waitForTfcPacingSlot,
} from "./site/pacing.js";
import { assertReadOnlyUrl } from "./site/selectors.js";

export const TFC_BASE_URL = "https://groups.tfctours.com";
export const TFC_LOGIN_URL = `${TFC_BASE_URL}/auth/login`;
export const TFC_DASHBOARD_URL = `${TFC_BASE_URL}/dashboard`;

const TFC_HOST_RE = /^https:\/\/groups\.tfctours\.com(\/|$)/i;

export const PROFILE_DIR = join(HOME_DIR, "chrome-profile");
export const CDP_PORT = Number(process.env.TFC_MCP_CDP_PORT ?? 9336);
export const CDP_URL = `http://127.0.0.1:${CDP_PORT}`;

let browser: Browser | null = null;
let pageLockTail: Promise<void> = Promise.resolve();

/**
 * Serializes Playwright Page operations in strict FIFO order (Spec 0001).
 * Prevents concurrent MCP tool calls from colliding on `page.goto()` inside the shared Chrome session.
 */
export async function withBrowserPageLock<T>(
  work: () => Promise<T>,
): Promise<T> {
  const prev = pageLockTail;
  let release!: () => void;
  pageLockTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await work();
  } finally {
    release();
  }
}

export async function isCdpUp(): Promise<boolean> {
  try {
    const res = await fetch(`${CDP_URL}/json/version`, {
      signal: AbortSignal.timeout(1_500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function resetTfcBrowserConnection(): void {
  browser = null;
}

export async function launchDedicatedChrome(
  initialUrl: string = TFC_LOGIN_URL,
): Promise<void> {
  const chromePath = chromeExecutable();
  mkdirSync(PROFILE_DIR, { recursive: true });
  const child = spawn(
    chromePath,
    [
      `--user-data-dir=${PROFILE_DIR}`,
      `--remote-debugging-port=${CDP_PORT}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-backgrounding-occluded-windows",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      initialUrl,
    ],
    { detached: true, stdio: "ignore", windowsHide: false },
  );
  child.unref();

  for (let i = 0; i < 40; i++) {
    if (await isCdpUp()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(
    `Dedicated Chrome launched (${PROFILE_DIR}), but CDP port ${CDP_PORT} did not respond within 20s.`,
  );
}

async function ensureCdpHasPageTarget(initialUrl: string): Promise<void> {
  try {
    const res = await fetch(`${CDP_URL}/json/list`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) return;
    const targets = (await res.json()) as { type?: string }[];
    const hasPage = Array.isArray(targets) && targets.some((t) => t.type === "page");
    if (!hasPage) {
      await fetch(`${CDP_URL}/json/new?${encodeURIComponent(initialUrl)}`, {
        method: "PUT",
        signal: AbortSignal.timeout(3_000),
      }).catch(() => undefined);
    }
  } catch {
    // Best-effort preflight
  }
}

export async function resolveCdpWebSocketUrl(
  cdpBaseUrl: string = CDP_URL,
): Promise<string> {
  try {
    const res = await fetch(`${cdpBaseUrl}/json/version`, {
      signal: AbortSignal.timeout(2_500),
    });
    if (!res.ok) return cdpBaseUrl;
    const data = (await res.json()) as { webSocketDebuggerUrl?: unknown };
    if (
      typeof data.webSocketDebuggerUrl === "string" &&
      data.webSocketDebuggerUrl.startsWith("ws://")
    ) {
      return data.webSocketDebuggerUrl;
    }
  } catch {
    // Fall back to base URL
  }
  return cdpBaseUrl;
}

function encodeMaskedTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  const mask = randomBytes(4);
  let header: Buffer;
  if (payload.length < 126) {
    header = Buffer.from([0x81, 0x80 | payload.length]);
  } else if (payload.length < 65_536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) {
    masked[i] = (payload[i] ?? 0) ^ (mask[i & 3] ?? 0);
  }
  return Buffer.concat([header, mask, masked]);
}

function extractWebSocketMessages(input: Buffer): {
  messages: string[];
  rest: Buffer;
} {
  const messages: string[] = [];
  let buf = input;
  while (buf.length >= 2) {
    const b0 = buf[0] ?? 0;
    const b1 = buf[1] ?? 0;
    const opcode = b0 & 0x0f;
    const isMasked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let offset = 2;
    if (payloadLen === 126) {
      if (buf.length < 4) break;
      payloadLen = buf.readUInt16BE(2);
      offset = 4;
    } else if (payloadLen === 127) {
      if (buf.length < 10) break;
      payloadLen = Number(buf.readBigUInt64BE(2));
      offset = 10;
    }
    const maskLen = isMasked ? 4 : 0;
    if (buf.length < offset + maskLen + payloadLen) break;
    const rawPayload = Buffer.from(
      buf.subarray(offset + maskLen, offset + maskLen + payloadLen),
    );
    if (isMasked) {
      const mask = buf.subarray(offset, offset + 4);
      for (let i = 0; i < rawPayload.length; i++) {
        rawPayload[i] = (rawPayload[i] ?? 0) ^ (mask[i & 3] ?? 0);
      }
    }
    buf = buf.subarray(offset + maskLen + payloadLen);
    if (opcode === 0x1) {
      messages.push(rawPayload.toString("utf8"));
    }
  }
  return { messages, rest: buf };
}

/**
 * Unfreezes Chrome 158+ `page` and `browser_ui` targets (e.g. `chrome://omnibox-popup.top-chrome/`)
 * left paused in `WaitingForDebugger` by a disconnected CDP client so `connectOverCDP` never hangs.
 */
export async function unstickWaitingDebuggerTargets(
  wsBrowserUrl: string,
  timeoutMs = 2_500,
): Promise<number> {
  let parsed: URL;
  try {
    parsed = new URL(wsBrowserUrl);
  } catch {
    return 0;
  }
  if (
    parsed.protocol !== "ws:" ||
    (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost")
  ) {
    return 0;
  }

  return new Promise<number>((resolve) => {
    let settled = false;
    const finish = (count: number, destroyFn?: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      destroyFn?.();
      resolve(count);
    };

    const req = httpRequest({
      hostname: parsed.hostname,
      port: Number(parsed.port) || CDP_PORT,
      path: `${parsed.pathname}${parsed.search}`,
      method: "GET",
      agent: false,
      headers: {
        Host: parsed.host,
        Upgrade: "websocket",
        Connection: "Upgrade",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        "Sec-WebSocket-Version": "13",
      },
    });

    const timer = setTimeout(() => {
      finish(0, () => req.destroy());
    }, timeoutMs);

    req.on("error", () => finish(0));
    req.on("response", () => finish(0, () => req.destroy()));

    req.on("upgrade", (_res, socket, head) => {
      let recvBuf: Buffer = head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
      let nextId = 1;
      const pending = new Map<
        number,
        {
          resolveMsg: (val: Record<string, unknown>) => void;
          rejectMsg: (err: Error) => void;
        }
      >();

      const rejectAll = (err: Error) => {
        for (const [, entry] of pending) {
          entry.rejectMsg(err);
        }
        pending.clear();
      };

      const processBuffer = () => {
        const { messages, rest } = extractWebSocketMessages(recvBuf);
        recvBuf = Buffer.from(rest);
        for (const raw of messages) {
          try {
            const msg = JSON.parse(raw) as Record<string, unknown>;
            if (typeof msg.id === "number") {
              const waiter = pending.get(msg.id);
              if (waiter) {
                pending.delete(msg.id);
                waiter.resolveMsg(msg);
              }
            }
          } catch {
            // Ignore malformed frame
          }
        }
      };

      socket.on("data", (chunk: Buffer) => {
        recvBuf = Buffer.concat([recvBuf, chunk]);
        processBuffer();
      });
      socket.on("error", () => {
        rejectAll(new Error("CDP socket error"));
        finish(0, () => socket.destroy());
      });
      socket.on("close", () => {
        rejectAll(new Error("CDP socket closed"));
        finish(0);
      });

      const sendCdp = (
        method: string,
        params?: Record<string, unknown>,
        sessionId?: string,
      ): Promise<Record<string, unknown>> =>
        new Promise((resolveMsg, rejectMsg) => {
          const id = nextId++;
          pending.set(id, { resolveMsg, rejectMsg });
          const payload: Record<string, unknown> = { id, method };
          if (params) payload.params = params;
          if (sessionId) payload.sessionId = sessionId;
          socket.write(encodeMaskedTextFrame(JSON.stringify(payload)));
        });

      processBuffer();

      void (async () => {
        let resumed = 0;
        try {
          const targetsMsg = await sendCdp("Target.getTargets");
          const resultObj = targetsMsg.result as
            | { targetInfos?: Array<{ targetId?: unknown; type?: unknown }> }
            | undefined;
          const targetInfos = Array.isArray(resultObj?.targetInfos)
            ? resultObj.targetInfos
            : [];

          for (const target of targetInfos) {
            if (
              typeof target.targetId !== "string" ||
              (target.type !== "page" && target.type !== "browser_ui")
            ) {
              continue;
            }
            const attached = await sendCdp("Target.attachToTarget", {
              targetId: target.targetId,
              flatten: true,
            }).catch(() => null);
            const attachRes = attached?.result as
              | { sessionId?: unknown }
              | undefined;
            if (typeof attachRes?.sessionId === "string") {
              await sendCdp(
                "Runtime.runIfWaitingForDebugger",
                {},
                attachRes.sessionId,
              ).catch(() => null);
              await sendCdp("Target.detachFromTarget", {
                sessionId: attachRes.sessionId,
              }).catch(() => null);
              resumed++;
            }
          }
        } finally {
          finish(resumed, () => socket.destroy());
        }
      })();
    });

    req.end();
  });
}

export async function getBrowser(initialUrl?: string): Promise<Browser> {
  if (browser?.isConnected()) return browser;
  browser = null;
  if (!(await isCdpUp())) {
    await launchDedicatedChrome(initialUrl);
  }
  await ensureCdpHasPageTarget(initialUrl ?? TFC_DASHBOARD_URL);
  const cdpEndpoint = await resolveCdpWebSocketUrl();
  await unstickWaitingDebuggerTargets(cdpEndpoint);
  try {
    browser = await chromium.connectOverCDP(cdpEndpoint, { timeout: 15_000 });
  } catch {
    const retryEndpoint = await resolveCdpWebSocketUrl();
    await unstickWaitingDebuggerTargets(retryEndpoint);
    browser = await chromium.connectOverCDP(retryEndpoint, { timeout: 15_000 });
  }
  browser.on("disconnected", () => {
    browser = null;
  });
  return browser;
}

export async function getTfcPage(
  targetUrl: string = TFC_DASHBOARD_URL,
): Promise<Page> {
  assertReadOnlyUrl(targetUrl);
  assertTfcCircuitClosed();

  let b = await getBrowser(targetUrl);
  let context = b.contexts()[0];
  if (!context) {
    browser = null;
    b = await getBrowser(targetUrl);
    context = b.contexts()[0];
  }
  if (!context) {
    throw new Error(
      "Dedicated Chrome has no default browser context; reopen with `npm run login`.",
    );
  }
  const existing = context
    .pages()
    .find((p) => !p.isClosed() && TFC_HOST_RE.test(p.url()));
  if (existing) return existing;

  const navigateWithGuards = async (page: Page): Promise<Page> => {
    assertTfcCircuitClosed();
    await waitForTfcPacingSlot();
    const resp = await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    if (resp && isTfcCircuitBreakerStatus(resp.status())) {
      const state = tripTfcCircuitBreaker({
        status: resp.status(),
        reason: `TFC navigation to ${targetUrl} returned HTTP ${resp.status()}`,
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
        reason: `${challenge} on ${targetUrl}`,
      });
      throw new TfcCooldownError({
        status: state.status,
        reason: state.reason,
        cooldownUntilIso: state.cooldownUntilIso,
      });
    }
    return page;
  };

  const blankTab = context
    .pages()
    .find((p) => !p.isClosed() && p.url() === "about:blank");
  if (blankTab) {
    return navigateWithGuards(blankTab);
  }

  const page = await context.newPage();
  return navigateWithGuards(page);
}
