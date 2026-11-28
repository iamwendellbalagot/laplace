import { describe, expect, it, vi } from "vitest";
import type { AppService } from "../../services/app-service";
import type { RookEvent } from "../../services/contracts";
import { computeDiffHunks } from "./diff-hunks";
import {
  buildDiffLensPrompt,
  diffLensKey,
  parseDiffLensResponse,
  validateDiffLensModel,
} from "./diff-lens";
import {
  cancelAllDiffLens,
  runDiffLens,
  useDiffLensStore,
} from "./diff-lens-runner";

describe("diff-lens", () => {
  it("builds a bounded hunk prompt and parses structured JSON response", () => {
    const hunks = computeDiffHunks(
      "export function add(a: number, b: number) {\n  return a + b;\n}\n",
      "export function add(a: number, b: number) {\n  return a - b;\n}\n",
    );
    const built = buildDiffLensPrompt({
      filePath: "src/math.ts",
      hunks,
      baselineLabel: "Working tree vs HEAD",
    });

    expect(built.includedHunks).toBe(1);
    expect(built.prompt).toContain("HUNK 0 @@ -2,1 +2,1 @@");
    expect(built.prompt).toContain("+ 2:   return a - b;");

    const parsed = parseDiffLensResponse({
      rawText: [
        "```json",
        JSON.stringify({
          summary: "Changed operator from addition to subtraction.",
          overallRisk: "high",
          hunks: [
            {
              hunkIndex: 0,
              intent: "Switches arithmetic sign.",
              risk: "high",
              findings: [
                {
                  kind: "bug",
                  line: 2,
                  title: "Inverted arithmetic",
                  detail: "add() now subtracts b instead of adding.",
                  suggestedAction: "fix",
                },
              ],
            },
          ],
        }),
        "```",
      ].join("\n"),
      filePath: "src/math.ts",
      digest: "dig-1",
      modelName: "Test Model",
      hunks,
      truncated: false,
    });

    expect(parsed.overallRisk).toBe("high");
    expect(parsed.hunks).toHaveLength(1);
    expect(parsed.hunks[0].findings[0].kind).toBe("bug");
    expect(parsed.hunks[0].findings[0].suggestedAction).toBe("fix");
  });

  it("completes runDiffLens on session/update text_delta and run_settled events", async () => {
    const hunks = computeDiffHunks("const a = 1;\n", "const a = 2;\n");
    let rookListener: ((event: RookEvent) => void) | undefined;
    const mockService = {
      startRookAsk: vi.fn(async () => ({
        providers: [{ id: "openai", name: "OpenAI", configured: true }],
        currentModel: {
          id: "gpt-test",
          name: "GPT Test",
          provider: "openai",
          configured: true,
        },
        capabilities: { modelCatalog: false },
      })),
      listenRook: vi.fn(async (listener: (event: RookEvent) => void) => {
        rookListener = listener;
        return () => {
          rookListener = undefined;
        };
      }),
      promptRookAsk: vi.fn(async (sessionId: string) => {
        rookListener?.({
          sessionId,
          message: {
            method: "session/update",
            params: { event: { type: "model_request_started" } },
          },
        } as RookEvent);
        rookListener?.({
          sessionId,
          message: {
            method: "session/update",
            params: {
              event: {
                type: "text_delta",
                text: JSON.stringify({
                  summary: "Updated constant value.",
                  overallRisk: "low",
                  hunks: [
                    {
                      hunkIndex: 0,
                      intent: "Changes constant a from 1 to 2.",
                      risk: "low",
                      findings: [],
                    },
                  ],
                }),
              },
            },
          },
        } as RookEvent);
        rookListener?.({
          sessionId,
          message: {
            method: "session/update",
            params: { event: { type: "run_settled", aborted: false } },
          },
        } as RookEvent);
      }),
      stopRookAsk: vi.fn(async () => undefined),
    } as unknown as AppService;

    await runDiffLens({
      service: mockService,
      projectId: "/tmp/proj",
      filePath: "src/a.ts",
      digest: "dig-test",
      hunks,
      baselineLabel: "Working tree vs HEAD",
    });

    const entry =
      useDiffLensStore.getState().entries[diffLensKey("/tmp/proj", "src/a.ts")];
    expect(entry?.status).toBe("ready");
    expect(entry?.result?.summary).toBe("Updated constant value.");
    expect(entry?.result?.hunks[0].intent).toBe(
      "Changes constant a from 1 to 2.",
    );
  });

  it("cancels active lens runs when cancelAllDiffLens is called", () => {
    const mockService = {
      stopRookAsk: vi.fn(async () => undefined),
    } as unknown as AppService;

    const key = diffLensKey("/tmp/proj", "src/b.ts");
    useDiffLensStore.getState().startRun(key, "sess-123");
    expect(useDiffLensStore.getState().entries[key]?.status).toBe("running");

    cancelAllDiffLens(mockService);

    expect(useDiffLensStore.getState().entries[key]?.status).toBe("idle");
  });

  it("gracefully handles thinking blocks, trailing commas, and fallback prose", () => {
    const hunks = computeDiffHunks("let a = 1;\n", "let a = 99;\n");

    // Case A: <think> tags + trailing commas
    const outputWithThink = `
<think>
Examining arithmetic changes in a.ts.
The variable a was bumped from 1 to 99.
</think>
\`\`\`json
{
  "summary": "Updated a to 99.",
  "overallRisk": "medium",
  "hunks": [
    {
      "hunkIndex": 1,
      "intent": "Increases value.",
      "risk": "medium",
      "findings": [],
    },
  ],
}
\`\`\`
`;
    const parsedA = parseDiffLensResponse({
      rawText: outputWithThink,
      filePath: "src/a.ts",
      digest: "dig-1",
      modelName: "Claude 3.7",
      hunks,
      truncated: false,
    });
    expect(parsedA.summary).toBe("Updated a to 99.");
    expect(parsedA.overallRisk).toBe("medium");
    expect(parsedA.hunks).toHaveLength(1);
    expect(parsedA.hunks[0].hunkIndex).toBe(0);

    // Case B: Raw conversational text (no JSON at all)
    const proseOutput =
      "I inspected the diff and noticed a potential high risk issue in calculating value.";
    const parsedB = parseDiffLensResponse({
      rawText: proseOutput,
      filePath: "src/a.ts",
      digest: "dig-1",
      modelName: "Ollama",
      hunks,
      truncated: false,
    });
    expect(parsedB.overallRisk).toBe("high");
    expect(parsedB.summary).toContain("inspected the diff");
    expect(parsedB.hunks).toHaveLength(1);
  });

  it("validates model preflight reporting Gen-Lens specific messages", () => {
    const noModel = validateDiffLensModel(null, []);
    expect(noModel?.kind).toBe("no_model");
    expect(noModel?.message).toContain("Gen-Lens");

    const unconfigured = validateDiffLensModel(
      {
        id: "claude-3-7-sonnet",
        name: "Claude 3.7 Sonnet",
        provider: "anthropic",
        configured: false,
      },
      [
        {
          id: "anthropic",
          name: "Anthropic",
          source: "provider",
          authMethods: [],
          configured: false,
          missingEnvironmentVariables: ["ANTHROPIC_API_KEY"],
        },
      ],
    );
    expect(unconfigured?.kind).toBe("provider_unconfigured");
    expect(unconfigured?.message).toContain("Gen-Lens");
    expect(unconfigured?.message).toContain("ANTHROPIC_API_KEY");
  });

  it("isolates cache keys and scan results across distinct commit and working scopes", async () => {
    const filePath = "src/scoped.ts";
    const kCommit1 = diffLensKey("/tmp/proj", filePath, "archive:base1..head1");
    const kCommit2 = diffLensKey("/tmp/proj", filePath, "archive:base2..head2");
    const kWorking = diffLensKey("/tmp/proj", filePath, "working:head");

    expect(kCommit1).not.toBe(kCommit2);
    expect(kCommit1).not.toBe(kWorking);
    expect(kCommit1).toBe("/tmp/proj\0archive:base1..head1\0src/scoped.ts");
    expect(kCommit2).toBe("/tmp/proj\0archive:base2..head2\0src/scoped.ts");
    expect(kWorking).toBe("/tmp/proj\0working:head\0src/scoped.ts");

    const hunks = computeDiffHunks("const v = 1;\n", "const v = 2;\n");
    let rookListener: ((event: RookEvent) => void) | undefined;
    const mockService = {
      startRookAsk: vi.fn(async () => ({
        providers: [
          {
            id: "openai",
            name: "OpenAI",
            source: "provider" as const,
            authMethods: [],
            configured: true,
          },
        ],
        currentModel: {
          id: "gpt-test",
          name: "GPT Test",
          provider: "openai",
          configured: true,
        },
        capabilities: { modelCatalog: false },
      })),
      listenRook: vi.fn(async (listener: (event: RookEvent) => void) => {
        rookListener = listener;
        return () => {
          rookListener = undefined;
        };
      }),
      promptRookAsk: vi.fn(async (sessionId: string) => {
        rookListener?.({
          sessionId,
          message: {
            method: "session/update",
            params: {
              event: {
                type: "text_delta",
                text: JSON.stringify({
                  summary: "Commit 1 audit.",
                  overallRisk: "low",
                  hunks: [
                    {
                      hunkIndex: 0,
                      intent: "Update v",
                      risk: "low",
                      findings: [],
                    },
                  ],
                }),
              },
            },
          },
        } as RookEvent);
        rookListener?.({
          sessionId,
          message: {
            method: "session/update",
            params: { event: { type: "run_settled", aborted: false } },
          },
        } as RookEvent);
      }),
      stopRookAsk: vi.fn(async () => undefined),
    } as unknown as AppService;

    // Run for Commit 1
    await runDiffLens({
      service: mockService,
      projectId: "/tmp/proj",
      filePath,
      scope: "archive:base1..head1",
      digest: "dig-1",
      hunks,
      baselineLabel: "Commit 1",
    });

    // Commit 1 has ready entry
    const store = useDiffLensStore.getState();
    expect(store.entries[kCommit1]?.status).toBe("ready");
    expect(store.entries[kCommit1]?.result?.summary).toBe("Commit 1 audit.");

    // Commit 2 and working scope must be empty (isolated)
    expect(store.entries[kCommit2]).toBeUndefined();
    expect(store.entries[kWorking]).toBeUndefined();
  });
});
