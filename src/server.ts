import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { shapes, type Core } from "./core.js";
import { HOME_DIR, atomicWriteFileSync } from "./platform.js";
import { RemoteCore } from "./remote.js";
import { TfcCooldownError } from "./site/pacing.js";

export const DEFAULT_PORT = Number(process.env.TFC_MCP_PORT ?? 8790);
export const TOKEN_FILE = join(HOME_DIR, "token");

export const RPC_METHODS = {
  status: true,
  inventory_summary: true,
  calculator_catalog: true,
  packages_search: true,
  packages_compare: true,
  package_details: true,
  group_tickets_search: true,
  flights_search: true,
  umrah_calculator: true,
  tour_calculator: true,
  package_vs_diy: true,
  bookings_list: true,
  format_quote: true,
  export_alramlah: true,
  exportAlramlah: true,
  push_alramlah: true,
} as const satisfies Record<keyof Core, true>;

export type CoordinatorRole = "owner" | "client" | "none";

export interface CoordinatorHandle {
  role: CoordinatorRole;
  port: number;
  server?: Server;
  close: () => Promise<void>;
}

const sendJson = (res: ServerResponse, code: number, data: unknown): void => {
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(data));
};

function readBody(req: IncomingMessage, limitBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error("Request body exceeds maximum size."));
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function tokensMatch(
  expectedHex: string,
  candidate: string | undefined,
): boolean {
  if (!candidate) return false;
  const a = Buffer.from(expectedHex, "utf8");
  const b = Buffer.from(candidate, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function startCoordinatorServer(
  core: Core,
  options?: { port?: number; tokenFile?: string; probeRetries?: number },
): Promise<CoordinatorHandle> {
  const port = options?.port ?? DEFAULT_PORT;
  const tokenFile = options?.tokenFile ?? TOKEN_FILE;
  const probeRetries = options?.probeRetries ?? 6;
  const token = randomBytes(24).toString("hex");
  const allowedHosts = new Set([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
  ]);

  const server = createServer(async (req, res) => {
    try {
      if (!allowedHosts.has(req.headers.host ?? "")) {
        return sendJson(res, 403, { error: "Forbidden host header." });
      }
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);

      if (req.method === "GET" && url.pathname === "/api/health") {
        return sendJson(res, 200, { name: "tfctours-mcp", version: "0.1.0" });
      }

      const rawHeader = req.headers["x-tfc-token"];
      const providedToken = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
      if (!tokensMatch(token, providedToken)) {
        return sendJson(res, 401, { error: "Missing or invalid x-tfc-token." });
      }

      const rawMethod = url.pathname.match(/^\/api\/(\w+)$/)?.[1];
      if (
        req.method === "POST" &&
        rawMethod &&
        Object.hasOwn(RPC_METHODS, rawMethod)
      ) {
        const method = rawMethod as keyof Core;
        const raw = (await readBody(req, 1024 * 1024)).toString("utf8") || "{}";
        const rawShapes = shapes as Record<string, z.ZodRawShape | undefined>;
        const shape = rawShapes[method];
        const parsedArgs = shape
          ? z.object(shape).parse(JSON.parse(raw))
          : undefined;
        const fn = core[method] as (arg: unknown) => Promise<unknown>;
        return sendJson(res, 200, await fn.call(core, parsedArgs));
      }

      sendJson(res, 404, { error: "Endpoint not found." });
    } catch (err: unknown) {
      if (err instanceof TfcCooldownError) {
        const httpStatus =
          typeof err.status === "number" ? err.status : 429;
        return sendJson(res, 429, {
          error: `HTTP ${httpStatus}: ${err.message}`,
          code: "COOLDOWN_ACTIVE",
          httpStatus,
          cooldownUntilIso: err.cooldownUntilIso,
          reason: err.reason,
        });
      }
      const message =
        err instanceof z.ZodError
          ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
          : err instanceof Error
            ? err.message
            : String(err);
      sendJson(res, 400, { error: message });
    }
  });

  const bound = await new Promise<boolean>((resolve) => {
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => resolve(true));
  });

  if (bound) {
    const addr = server.address();
    const actualPort =
      typeof addr === "object" && addr !== null ? addr.port : port;
    allowedHosts.add(`127.0.0.1:${actualPort}`);
    allowedHosts.add(`localhost:${actualPort}`);
    allowedHosts.add(`[::1]:${actualPort}`);

    atomicWriteFileSync(tokenFile, token, 0o600);

    let closed = false;
    return {
      role: "owner",
      port: actualPort,
      server,
      close: () => {
        if (closed) return Promise.resolve();
        closed = true;
        return new Promise<void>((resolve) => {
          server.close(() => {
            try {
              const current = readFileSync(tokenFile, "utf8").trim();
              if (tokensMatch(token, current)) {
                rmSync(tokenFile, { force: true });
              }
            } catch {
              // Ignore missing or already-removed token file
            }
            resolve();
          });
          server.closeAllConnections?.();
        });
      },
    };
  }

  for (let attempt = 0; attempt < probeRetries; attempt++) {
    const health = (await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(2_500),
    }).then(
      (r) => r.json(),
      () => null,
    )) as { name?: string } | null;

    if (health?.name === "tfctours-mcp") {
      return { role: "client", port, close: async () => undefined };
    }
    if (health) {
      return { role: "none", port, close: async () => undefined };
    }
    await new Promise((r) => setTimeout(r, 800));
  }

  return { role: "none", port, close: async () => undefined };
}

export async function ensureCoordinator(
  local: Core,
  options?: { port?: number; tokenFile?: string; probeRetries?: number },
): Promise<{
  core: Core;
  handle: CoordinatorHandle;
}> {
  const handle = await startCoordinatorServer(local, options);
  if (handle.role === "owner") {
    return { core: local, handle };
  }
  if (handle.role === "client") {
    return {
      core: new RemoteCore(handle.port, options?.tokenFile ?? TOKEN_FILE),
      handle,
    };
  }
  throw new Error(
    `Coordinator port ${handle.port} is occupied by a non-tfctours or unresponsive listener (role: "none").`,
  );
}
