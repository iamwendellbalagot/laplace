import { describe, expect, it, vi } from "vitest";
import type { AppService } from "../../services/app-service";
import type { RookEvent, RookInitResponse } from "../../services/contracts";
import { draftSkillWithRook } from "./skill-drafter";

const dummyInit: RookInitResponse = {
  sessionId: "s1",
  workspaceId: "/test/project",
  rookVersion: "1.0",
  mode: "ask",
  currentModel: null,
  providers: [],
  capabilities: {},
};

describe("draftSkillWithRook", () => {
  it("runs ephemeral ask and streams delta text into cleaned markdown", async () => {
    let capturedSessionId = "";
    let capturedListener: ((event: RookEvent) => void) | undefined;
    const service: Partial<AppService> = {
      startRookAsk: vi.fn(async (sessionId: string) => {
        capturedSessionId = sessionId;
        return dummyInit;
      }),
      selectRookModel: vi.fn(async () => ({
        id: "m1",
        provider: "p1",
        name: "m1",
      })),
      listenRook: vi.fn(async (listener: (event: RookEvent) => void) => {
        capturedListener = listener;
        return () => undefined;
      }),
      promptRookAsk: vi.fn(async (sessionId: string) => {
        capturedSessionId = sessionId;
        queueMicrotask(() => {
          if (!capturedListener) return;
          // emit delta 1
          capturedListener({
            sessionId: capturedSessionId,
            message: {
              method: "session/update",
              params: {
                event: {
                  type: "text_delta",
                  text: "```markdown\n---\nname: auto-fix\ndescription: auto fixes",
                },
              },
            },
          });
          // emit delta 2
          capturedListener({
            sessionId: capturedSessionId,
            message: {
              method: "session/update",
              params: {
                event: {
                  type: "text_delta",
                  text: "\n---\n\n# Auto-fix\n1. Run check.\n```",
                },
              },
            },
          });
          // emit settled
          capturedListener({
            sessionId: capturedSessionId,
            message: {
              method: "session/update",
              params: {
                event: {
                  type: "run_settled",
                },
              },
            },
          });
        });
      }),
      stopRookAsk: vi.fn(async () => undefined),
    };

    const deltas: string[] = [];
    const result = await draftSkillWithRook({
      service: service as AppService,
      projectId: "/test/project",
      goal: "create an auto-fix skill",
      onDelta: (delta) => {
        if (delta) deltas.push(delta);
      },
    });

    expect(deltas.length).toBe(2);
    expect(result).toBe(
      "---\nname: auto-fix\ndescription: auto fixes\n---\n\n# Auto-fix\n1. Run check.",
    );
  });

  it("aborts when signal is triggered", async () => {
    const service: Partial<AppService> = {
      startRookAsk: vi.fn(async () => dummyInit),
      listenRook: vi.fn(async () => () => undefined),
      promptRookAsk: vi.fn(async () => undefined),
      stopRookAsk: vi.fn(async () => undefined),
    };

    const controller = new AbortController();
    const promise = draftSkillWithRook({
      service: service as AppService,
      projectId: "/test/project",
      goal: "cancelled test",
      signal: controller.signal,
    });

    controller.abort();
    await expect(promise).rejects.toThrow("Draft cancelled.");
    expect(service.stopRookAsk).toHaveBeenCalled();
  });
});
