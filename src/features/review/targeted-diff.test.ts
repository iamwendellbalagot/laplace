import { describe, expect, it } from "vitest";
import { buildTargetedDiff } from "./targeted-diff";

const original = "a\nb\nc\nd\ne\n";
const modified = "a\nB\nc\nd\nE\n";

describe("buildTargetedDiff", () => {
  it("reverts only the hunk inside the stop and centers on it", () => {
    const result = buildTargetedDiff(original, modified, {
      startLine: 2,
      endLine: 2,
    });

    expect(result?.original).toBe("a\nb\nc\nd\nE\n");
    expect(result?.target).toEqual({ startLine: 2, endLine: 2, centerLine: 2 });
  });

  it("targets the other hunk when the stop covers it", () => {
    const result = buildTargetedDiff(original, modified, {
      startLine: 4,
      endLine: 5,
    });

    expect(result?.original).toBe("a\nB\nc\nd\ne\n");
    expect(result?.target).toEqual({ startLine: 5, endLine: 5, centerLine: 5 });
  });

  it("spans every hunk the stop covers and centers between them", () => {
    const result = buildTargetedDiff(original, modified, {
      startLine: 1,
      endLine: 5,
    });

    expect(result?.original).toBe("a\nb\nc\nd\ne\n");
    expect(result?.target).toEqual({ startLine: 2, endLine: 5, centerLine: 3 });
  });

  it("attributes a removal-only hunk to the line before the deletion", () => {
    const removed = buildTargetedDiff("a\nx\nb\n", "a\nb\n", {
      startLine: 1,
      endLine: 1,
    });
    const after = buildTargetedDiff("a\nx\nb\n", "a\nb\n", {
      startLine: 2,
      endLine: 2,
    });

    expect(removed?.original).toBe("a\nx\nb\n");
    expect(removed?.target.startLine).toBe(1);
    expect(after).toBeNull();
  });

  it("highlights only the stop's lines in a newly added file", () => {
    const modifiedLines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    const modified = `${modifiedLines.join("\n")}\n`;

    const result = buildTargetedDiff("", modified, {
      startLine: 14,
      endLine: 23,
    });

    const expected = [
      ...modifiedLines.slice(0, 13),
      ...modifiedLines.slice(23),
    ].join("\n");
    expect(result?.original).toBe(`${expected}\n`);
    expect(result?.target).toEqual({
      startLine: 14,
      endLine: 23,
      centerLine: 18,
    });
  });

  it("includes a removal at the top of the file in the first stop", () => {
    const result = buildTargetedDiff("x\na\nb\n", "a\nb\n", {
      startLine: 1,
      endLine: 1,
    });

    expect(result?.original).toBe("x\na\nb\n");
    expect(result?.target).toEqual({ startLine: 1, endLine: 1, centerLine: 1 });
  });

  it("returns null when the stop has no changes", () => {
    expect(
      buildTargetedDiff(original, modified, { startLine: 3, endLine: 3 }),
    ).toBeNull();
  });
});
