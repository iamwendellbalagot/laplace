import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppService } from "../../services/app-service";
import type { RookEvent } from "../../services/contracts";
import {
  cancelCodeReview,
  codeReviewKey,
  runCodeReview,
  useCodeReviewStore,
  type CodeReviewProgress,
} from "./code-review-runner";

const TEST_MODEL = {
  provider: "anthropic",
  id: "claude-sonnet-4",
  name: "Claude Sonnet 4",
};

const TEST_PROVIDER = {
  id: "anthropic",
  name: "Anthropic",
  configured: true,
  authMethods: [],
};

function createReviewService(
  onPrompt: (
    emit: (message: RookEvent["message"]) => void,
  ) => Promise<void> | void,
) {
  let listener: ((event: RookEvent) => void) | undefined;
  let capturedSessionId = "";

  const service = {
    startRookAsk: vi.fn(async (sessionId: string) => {
      capturedSessionId = sessionId;
      return {
        sessionId,
        providers: [TEST_PROVIDER],
        currentModel: TEST_MODEL,
        capabilities: {},
      };
    }),
    listRookModels: vi.fn(async () => ({
      models: [TEST_MODEL],
      currentModel: TEST_MODEL,
    })),
    selectRookModel: vi.fn(async () => undefined),
    listenRook: vi.fn(async (handler: (event: RookEvent) => void) => {
      listener = handler;
      return () => {
        if (listener === handler) listener = undefined;
      };
    }),
    promptRookAsk: vi.fn(async () => {
      const emit = (message: RookEvent["message"]) => {
        listener?.({ sessionId: capturedSessionId, message });
      };
      await onPrompt(emit);
    }),
    respondRookPermission: vi.fn(async () => undefined),
    stopRookAsk: vi.fn(async () => undefined),
  } as unknown as AppService;

  return { service };
}

afterEach(() => {
  useCodeReviewStore.setState({ entries: {} });
  vi.useRealTimers();
});

describe("runCodeReview live progress telemetry", () => {
  it("tracks collecting, tooling, drafting, and final done inspection trace", async () => {
    const scopeKey = "delta:working:head";
    const key = codeReviewKey("proj-1", scopeKey);
    const seenPhases: string[] = [];
    const unsubscribe = useCodeReviewStore.subscribe((state) => {
      const phase = state.entries[key]?.progress?.phase;
      if (phase && seenPhases[seenPhases.length - 1] !== phase) {
        seenPhases.push(phase);
      }
    });

    const { service } = createReviewService((emit) => {
      emit({
        method: "session/update",
        params: { event: { type: "model_request_started" } },
      });
      emit({
        method: "session/update",
        params: {
          event: {
            type: "tool_started",
            id: "tool-1",
            name: "read",
            summary: "Read src/app.ts (lines 1-40)",
          },
        },
      });

      const duringTool = useCodeReviewStore.getState().entries[key]?.progress;
      expect(duringTool?.phase).toBe("tooling");
      expect(duringTool?.phaseLabel).toBe("INSPECTING CODE (1)");
      expect(duringTool?.readFiles).toEqual(["src/app.ts"]);
      expect(duringTool?.activities[0]?.status).toBe("running");

      emit({
        method: "session/update",
        params: {
          event: {
            type: "tool_finished",
            id: "tool-1",
            status: "ok",
            durationMs: 42,
          },
        },
      });
      emit({
        method: "session/update",
        params: { event: { type: "model_request_started" } },
      });
      emit({
        method: "session/update",
        params: {
          event: {
            type: "text_delta",
            text: '{"verdict":"good_to_go","summary":"Looks clean.","reasoning":["Checked callers"],"verified":["app.ts"],"gaps":[],"defects":[]}',
          },
        },
      });
      emit({
        method: "session/update",
        params: {
          event: {
            type: "usage",
            inputTokens: 1200,
            outputTokens: 180,
          },
        },
      });
      emit({
        method: "session/update",
        params: { event: { type: "run_settled", aborted: false } },
      });
    });

    const result = await runCodeReview({
      service,
      projectId: "proj-1",
      scopeKey,
      label: "Working tree vs HEAD",
      collect: async () => ({
        text: "diff --git a/src/app.ts b/src/app.ts\n+1\n",
        fileCount: 1,
        omittedPaths: [],
      }),
    });
    unsubscribe();

    expect(result?.verdict).toBe("good_to_go");
    expect(seenPhases).toEqual([
      "collecting",
      "starting",
      "thinking",
      "tooling",
      "thinking",
      "drafting",
      "parsing",
      "done",
    ]);

    const entry = useCodeReviewStore.getState().entries[key];
    const progress = entry?.progress as CodeReviewProgress;
    expect(entry?.status).toBe("ready");
    expect(progress.turns).toBe(2);
    expect(progress.toolCalls).toBe(1);
    expect(progress.activeTools).toBe(0);
    expect(progress.readFiles).toEqual(["src/app.ts"]);
    expect(progress.inputTokens).toBe(1200);
    expect(progress.outputTokens).toBe(180);
    expect(progress.activities).toEqual([
      expect.objectContaining({
        id: "tool-1",
        name: "read",
        status: "ok",
        durationMs: 42,
      }),
    ]);
  });

  it("marks running tools as error when review fails mid-inspection", async () => {
    const scopeKey = "delta:working:head";
    const key = codeReviewKey("proj-1", scopeKey);
    const { service } = createReviewService((emit) => {
      emit({
        method: "session/update",
        params: { event: { type: "model_request_started" } },
      });
      emit({
        method: "session/update",
        params: {
          event: {
            type: "tool_started",
            id: "tool-stuck",
            name: "rook_search",
            summary: "Search handleSubmit",
          },
        },
      });
      emit({
        method: "session/update",
        params: {
          event: { type: "error", message: "Upstream model disconnected" },
        },
      });
      emit({
        method: "session/update",
        params: { event: { type: "run_settled", aborted: false } },
      });
    });

    const result = await runCodeReview({
      service,
      projectId: "proj-1",
      scopeKey,
      label: "Working tree vs HEAD",
      collect: async () => ({
        text: "diff --git a/src/app.ts b/src/app.ts\n+1\n",
        fileCount: 1,
        omittedPaths: [],
      }),
    });

    expect(result).toBeNull();
    const entry = useCodeReviewStore.getState().entries[key];
    expect(entry?.status).toBe("error");
    expect(entry?.error).toBe("Upstream model disconnected");
    expect(entry?.progress?.phase).toBe("error");
    expect(entry?.progress?.activities[0]?.status).toBe("error");
  });

  it("clears active progress and stops the ask session when cancelled", async () => {
    const scopeKey = "delta:working:head";
    const key = codeReviewKey("proj-1", scopeKey);
    let resolvePrompt!: () => void;
    const promptPaused = new Promise<void>((resolve) => {
      resolvePrompt = resolve;
    });

    const { service } = createReviewService(async (emit) => {
      emit({
        method: "session/update",
        params: {
          event: {
            type: "tool_started",
            id: "tool-1",
            name: "read",
            summary: "Read src/app.ts",
          },
        },
      });
      await promptPaused;
    });

    const pending = runCodeReview({
      service,
      projectId: "proj-1",
      scopeKey,
      label: "Working tree vs HEAD",
      collect: async () => ({
        text: "diff --git a/src/app.ts b/src/app.ts\n+1\n",
        fileCount: 1,
        omittedPaths: [],
      }),
    });

    await vi.waitFor(() => {
      expect(useCodeReviewStore.getState().entries[key]?.status).toBe(
        "running",
      );
    });

    cancelCodeReview(service, "proj-1", scopeKey);
    resolvePrompt();
    const result = await pending;

    expect(result).toBeNull();
    expect(useCodeReviewStore.getState().entries[key]).toEqual({
      status: "idle",
      result: null,
      error: null,
      progress: null,
    });
    expect(service.stopRookAsk).toHaveBeenCalled();
  });

  it("parses final turn verdict even when earlier turns emitted braces or code snippets", async () => {
    const { service } = createReviewService((emit) => {
      emit({
        method: "session/update",
        params: { event: { type: "model_request_started" } },
      });
      emit({
        method: "session/update",
        params: {
          event: {
            type: "message_complete",
            text: "Inspecting {foo} first:\n```ts\nconst x = { a: 1 };\n```",
          },
        },
      });
      emit({
        method: "session/update",
        params: { event: { type: "model_request_started" } },
      });
      emit({
        method: "session/update",
        params: {
          event: {
            type: "message_complete",
            text: '{"verdict":"good_to_go","summary":"Verified clean.","reasoning":[],"verified":[],"gaps":[],"defects":[]}',
          },
        },
      });
      emit({
        method: "session/update",
        params: { event: { type: "run_settled", aborted: false } },
      });
    });

    const result = await runCodeReview({
      service,
      projectId: "proj-1",
      scopeKey: "delta:working:head",
      label: "Working tree",
      collect: async () => ({
        text: "diff --git a/src/a.ts b/src/a.ts\n+1\n",
        fileCount: 0,
        omittedPaths: ["src/big.ts"],
      }),
    });

    expect(result?.verdict).toBe("good_to_go");
    expect(result?.summary).toBe("Verified clean.");
  });

  it("denies session/request_permission using top-level event.message.id and recovers if Rook still finishes", async () => {
    const { service } = createReviewService((emit) => {
      emit({
        method: "session/request_permission",
        id: "rook:permission:1",
        params: {
          sessionId: "sess",
          request: { toolName: "rook_agent" },
        },
      });
      emit({
        method: "session/update",
        params: {
          event: {
            type: "error",
            message: "Permission denied; tool requires approval.",
          },
        },
      });
      emit({
        method: "session/update",
        params: {
          event: {
            type: "message_complete",
            text: '{"verdict":"good_to_go","summary":"Recovered cleanly.","reasoning":[],"verified":[],"gaps":[],"defects":[]}',
          },
        },
      });
      emit({
        method: "session/update",
        params: { event: { type: "run_settled", aborted: false } },
      });
    });

    const result = await runCodeReview({
      service,
      projectId: "proj-1",
      scopeKey: "delta:working:head",
      label: "Working tree",
      collect: async () => ({
        text: "diff --git a/src/a.ts b/src/a.ts\n+1\n",
        fileCount: 1,
        omittedPaths: [],
      }),
    });

    expect(service.respondRookPermission).toHaveBeenCalledWith(
      expect.any(String),
      "rook:permission:1",
      "deny",
    );
    expect(result?.verdict).toBe("good_to_go");
    expect(result?.summary).toBe("Recovered cleanly.");
  });
});
