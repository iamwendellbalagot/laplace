import { beforeEach, describe, expect, it } from "vitest";
import {
  applyRookEventToWorker,
  MAX_WORKTREE_WORKERS,
  useWorkerStore,
  type WorktreeWorkerSlot,
} from "./worker-store";

function makeWorker(
  index: number,
  overrides: Partial<WorktreeWorkerSlot> = {},
): WorktreeWorkerSlot {
  return {
    id: `w-${index}`,
    projectId: "/repo",
    label: `W${index}`,
    branch: `laplace/w-${index}`,
    worktreePath: `/tmp/wt-${index}`,
    sessionId: `sess-${index}`,
    model: { provider: "openai", id: "gpt-5", name: "GPT-5" },
    status: "settled",
    messages: [],
    draft: "",
    promptPending: false,
    todos: [],
    receipt: null,
    snapshot: null,
    startedAt: 1000,
    ...overrides,
  };
}

describe("worker-store", () => {
  beforeEach(() => {
    useWorkerStore.getState().reset();
  });

  it("caps concurrent worktree workers per project at MAX_WORKTREE_WORKERS (4)", () => {
    const store = useWorkerStore.getState();
    for (let i = 1; i <= MAX_WORKTREE_WORKERS; i++) {
      expect(store.addWorker(makeWorker(i))).toBe(true);
    }
    expect(useWorkerStore.getState().workers).toHaveLength(4);
    expect(store.addWorker(makeWorker(5))).toBe(false);
    expect(useWorkerStore.getState().workers).toHaveLength(4);

    store.removeWorker("w-2");
    expect(useWorkerStore.getState().workers).toHaveLength(3);
    expect(store.addWorker(makeWorker(5))).toBe(true);
    expect(useWorkerStore.getState().workers).toHaveLength(4);
  });

  it("hydrates recovered candidate worktrees up to remaining project capacity", () => {
    const store = useWorkerStore.getState();
    store.addWorker(makeWorker(1));
    store.hydrateRecoveredWorkers("/repo", [
      makeWorker(1),
      makeWorker(2),
      makeWorker(3),
      makeWorker(4),
      makeWorker(5),
    ]);
    expect(useWorkerStore.getState().workers.map((w) => w.id)).toEqual([
      "w-1",
      "w-2",
      "w-3",
      "w-4",
    ]);
  });

  it("applies Rook streaming, subagent, permission, receipt, and settle events to an isolated worker", () => {
    let worker = makeWorker(1);

    worker = applyRookEventToWorker(worker, {
      sessionId: "sess-1",
      message: {
        method: "session/update",
        params: { runId: "run-1", event: { type: "model_request_started" } },
      },
    }).worker;
    expect(worker.status).toBe("running");
    expect(worker.runId).toBe("run-1");

    worker = applyRookEventToWorker(worker, {
      sessionId: "sess-1",
      message: {
        method: "session/update",
        params: {
          runId: "run-1",
          event: {
            type: "subagent_started",
            id: "sa-1",
            name: "explorer",
            task: "Find callers",
          },
        },
      },
    }).worker;

    worker = applyRookEventToWorker(worker, {
      sessionId: "sess-1",
      message: {
        method: "session/update",
        params: {
          runId: "run-1",
          event: {
            type: "subagent_finished",
            id: "sa-1",
            name: "explorer",
            status: "ok",
            durationMs: 420,
            summary: "Found src/a.ts:10",
          },
        },
      },
    }).worker;

    worker = applyRookEventToWorker(worker, {
      sessionId: "sess-1",
      message: {
        method: "session/request_permission",
        params: {
          requestId: "perm-1",
          request: {
            toolName: "bash",
            path: "pnpm test",
            folderPath: "/tmp/wt-1",
            access: "execute",
            command: "pnpm test",
          },
        },
      },
    }).worker;
    expect(worker.status).toBe("waiting_approval");
    expect(worker.pendingPermission?.permissionId).toBe("perm-1");

    worker = applyRookEventToWorker(worker, {
      sessionId: "sess-1",
      message: {
        method: "session/update",
        params: {
          runId: "run-1",
          event: { type: "text_delta", text: "Done." },
        },
      },
    }).worker;

    const settled = applyRookEventToWorker(worker, {
      sessionId: "sess-1",
      message: {
        method: "session/update",
        params: {
          runId: "run-1",
          event: { type: "run_settled", aborted: false },
        },
      },
    });
    expect(settled.settled).toEqual({ aborted: false });
    worker = settled.worker;
    expect(worker.status).toBe("settled");
    expect(worker.runId).toBeUndefined();
    expect(worker.pendingPermission).toBeUndefined();

    worker = applyRookEventToWorker(worker, {
      sessionId: "sess-1",
      message: {
        method: "session/update",
        params: {
          runId: "run-1",
          event: {
            type: "task_receipt",
            text: "receipt",
            summary: {
              outcome: "finished",
              verificationStatus: "verified",
              editedFiles: ["src/a.ts"],
              unattributedFiles: [],
              checks: [{ label: "pnpm test", status: "passed" }],
              partial: false,
            },
          },
        },
      },
    }).worker;
    expect(worker.receipt?.verificationStatus).toBe("verified");
    expect(worker.messages[0]?.receipt?.verificationStatus).toBe("verified");
    expect(worker.messages[0]?.tools?.[0]?.isSubagent).toBe(true);
    expect(worker.messages[0]?.tools?.[0]?.output).toBe("Found src/a.ts:10");
  });
});
