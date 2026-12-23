import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Core } from "../../src/core.js";
import { TaskTracker } from "../../src/patience.js";
import { RemoteCore } from "../../src/remote.js";
import { startCoordinatorServer, type CoordinatorHandle } from "../../src/server.js";

const handles: CoordinatorHandle[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (handles.length) {
    await handles.pop()?.close();
  }
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Coordinator Single-Owner Election & Timeout Shield (Spec 0001)", () => {
  it("covers: AC-1 — elects first process as owner, enforces Host & X-Tfc-Token, and proxies sibling RemoteCore", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "tfc-coord-"));
    tempDirs.push(tmp);
    const tokenFile = join(tmp, "token");

    const stubCore: Core = {
      status: async (args) => ({ ok: true, detailed: args.detailed ?? true }),
      inventory_summary: async () => ({ totalPackages: 0 }),
      calculator_catalog: async () => ({ hotelsCount: 0 }),
      packages_search: async () => ({ results: [] }),
      packages_compare: async () => ({ packages: [] }),
      package_details: async () => ({}),
      group_tickets_search: async () => ({ results: [] }),
      flights_search: async () => ({ results: [] }),
      umrah_calculator: async () => ({}),
      tour_calculator: async () => ({}),
      package_vs_diy: async () => ({}),
      bookings_list: async () => ({ readOnly: true }),
      format_quote: async () => ({ whatsappQuote: "" }),
      export_alramlah: async () => ({ schemaVersion: "al-ramlah-vendor-sync/v2.1", vendor: "tfctours", packages: [], tickets: [] }),
      exportAlramlah: async () => ({ schemaVersion: "al-ramlah-vendor-sync/v2.1", vendor: "tfctours", packages: [], tickets: [] }),
      push_alramlah: async (args) => ({ ok: true, status: 200, dryRun: args.dryRun ?? false }),
    };

    const owner = await startCoordinatorServer(stubCore, {
      port: 0,
      tokenFile,
    });
    handles.push(owner);
    expect(owner.role).toBe("owner");
    expect(owner.port).toBeGreaterThan(0);

    // Reject missing token (401)
    const unauth = await fetch(`http://127.0.0.1:${owner.port}/api/status`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(unauth.status).toBe(401);

    // Second process on same port elects as client
    const sibling = await startCoordinatorServer(stubCore, {
      port: owner.port,
      tokenFile,
      probeRetries: 2,
    });
    handles.push(sibling);
    expect(sibling.role).toBe("client");

    // RemoteCore proxies authenticated calls to owner
    const token = readFileSync(tokenFile, "utf8").trim();
    expect(token.length).toBe(48);

    const remote = new RemoteCore(owner.port, tokenFile);
    const result = await remote.status({ detailed: false });
    expect(result).toEqual({ ok: true, detailed: false });

    const pushResult = await remote.push_alramlah({ dryRun: true });
    expect(pushResult).toEqual({ ok: true, status: 200, dryRun: true });
  });

  it("covers: AC-2 — hands off slow calls as task_id before timeout and collects result via waitForTasks", async () => {
    const tracker = new TaskTracker(40);
    const slowWork = new Promise<{ done: true }>((resolve) => {
      setTimeout(() => resolve({ done: true }), 120);
    });

    const initial = await tracker.runPatient("tfc_status", slowWork);
    expect(initial).toMatchObject({ still_working: true });
    const taskId = (initial as { task_id: string }).task_id;

    const waited = await tracker.waitForTasks([taskId], 2, 1_000);
    expect(waited.finished).toBe(true);
    expect(waited.tasks[0]).toMatchObject({
      task_id: taskId,
      status: "done",
      result: { done: true },
    });
  });
});
