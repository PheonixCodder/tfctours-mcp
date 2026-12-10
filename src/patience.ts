import { randomUUID } from "node:crypto";

export interface TrackedTask {
  task_id: string;
  tool: string;
  started: string;
  status: "running" | "done" | "failed";
  result?: unknown;
  error?: string;
}

export const COMPLETED_TASK_TTL_MS = 15 * 60 * 1_000;
export const MAX_COMPLETED_TASKS = 50;

export class TaskTracker {
  private readonly tasks = new Map<string, TrackedTask>();
  private readonly completedAtMs = new Map<string, number>();
  private readonly completedLruOrder: string[] = [];
  private readonly completedTtlMs: number;
  private readonly maxCompleted: number;
  private readonly nowFn: () => number;

  constructor(
    private readonly patienceMs: number = 45_000,
    options?: {
      completedTtlMs?: number;
      maxCompleted?: number;
      nowFn?: () => number;
    },
  ) {
    this.completedTtlMs = Math.max(
      1,
      options?.completedTtlMs ?? COMPLETED_TASK_TTL_MS,
    );
    this.maxCompleted = Math.max(
      1,
      options?.maxCompleted ?? MAX_COMPLETED_TASKS,
    );
    this.nowFn = options?.nowFn ?? Date.now;
  }

  private removeTask(taskId: string): void {
    this.tasks.delete(taskId);
    this.completedAtMs.delete(taskId);
    const idx = this.completedLruOrder.indexOf(taskId);
    if (idx >= 0) {
      this.completedLruOrder.splice(idx, 1);
    }
  }

  private touchCompletedLru(taskId: string): void {
    const idx = this.completedLruOrder.indexOf(taskId);
    if (idx >= 0) {
      this.completedLruOrder.splice(idx, 1);
    }
    this.completedLruOrder.push(taskId);
    if (!this.completedAtMs.has(taskId)) {
      this.completedAtMs.set(taskId, this.nowFn());
    }
  }

  private evictCompletedTasks(): void {
    const now = this.nowFn();
    for (const [taskId, completedMs] of this.completedAtMs) {
      if (now - completedMs >= this.completedTtlMs) {
        this.removeTask(taskId);
      }
    }
    while (this.completedLruOrder.length > this.maxCompleted) {
      const oldest = this.completedLruOrder.shift();
      if (oldest) {
        this.tasks.delete(oldest);
        this.completedAtMs.delete(oldest);
      }
    }
  }

  listSummaries(): Omit<TrackedTask, "result">[] {
    this.evictCompletedTasks();
    return [...this.tasks.values()].map(({ result: _result, ...rest }) => rest);
  }

  async runPatient<T>(tool: string, work: Promise<T>): Promise<T | {
    still_working: true;
    task_id: string;
    note: string;
  }> {
    this.evictCompletedTasks();
    const task: TrackedTask = {
      task_id: `task-${randomUUID().slice(0, 8)}`,
      tool,
      started: new Date(this.nowFn()).toISOString(),
      status: "running",
    };

    const markSettled = (): void => {
      if (this.tasks.has(task.task_id)) {
        this.completedAtMs.set(task.task_id, this.nowFn());
        this.touchCompletedLru(task.task_id);
        this.evictCompletedTasks();
      }
    };

    const settled = work.then(
      (result) => {
        task.status = "done";
        task.result = result;
        markSettled();
      },
      (err: unknown) => {
        task.status = "failed";
        task.error = err instanceof Error ? err.message : String(err);
        markSettled();
      },
    );

    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), this.patienceMs);
    });

    const winner = await Promise.race([
      settled.then(() => "settled" as const),
      late,
    ]);
    if (timer) clearTimeout(timer);

    if (winner === "settled") {
      return work;
    }

    this.tasks.set(task.task_id, task);
    if (task.status !== "running") {
      this.completedAtMs.set(task.task_id, this.nowFn());
      this.touchCompletedLru(task.task_id);
      this.evictCompletedTasks();
    }
    return {
      still_working: true,
      task_id: task.task_id,
      note: `TFC portal call is still working. Call tfc_wait with task_ids ["${task.task_id}"] to collect the result; do not repeat ${tool}.`,
    };
  }

  async waitForTasks(
    taskIds: string[] | undefined,
    timeoutSeconds: number,
    maxWaitMs: number = Math.max(1_000, this.patienceMs - 5_000),
  ): Promise<{
    finished: boolean;
    tasks: (TrackedTask | { task_id: string; status: "unknown"; note: string })[];
  }> {
    this.evictCompletedTasks();
    const ids =
      taskIds && taskIds.length > 0
        ? taskIds
        : [...this.tasks.keys()];

    const deadline = Date.now() + Math.min(timeoutSeconds * 1_000, maxWaitMs);
    while (
      Date.now() < deadline &&
      ids.some((id) => this.tasks.get(id)?.status === "running")
    ) {
      await new Promise((r) => setTimeout(r, 200));
    }

    this.evictCompletedTasks();
    const resolved = ids.map((id) => {
      const existing = this.tasks.get(id);
      if (existing) {
        if (existing.status !== "running") {
          this.touchCompletedLru(id);
        }
        return existing;
      }
      return {
        task_id: id,
        status: "unknown" as const,
        note: "This tfctours-mcp process restarted since that task_id was issued.",
      };
    });
    const finished = resolved.every((t) => t.status !== "running");
    return { finished, tasks: resolved };
  }
}
