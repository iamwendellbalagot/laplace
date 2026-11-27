import { describe, expect, it } from "vitest";
import { computeDiffHunks } from "./diff-hunks";
import { buildDiffLensPrompt, parseDiffLensResponse } from "./diff-lens";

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
});
