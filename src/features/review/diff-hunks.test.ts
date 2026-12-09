import { describe, expect, it } from "vitest";
import { computeDiffHunks, impactRoleLabel } from "./diff-hunks";

describe("computeDiffHunks", () => {
  it("extracts tight coordinates for multi-hunk replacements, insertions, and deletions", () => {
    const original = "line 1\nline 2\nline 3\nline 4\nline 5\n";
    const modified = "line 1\nline TWO\nline 3\nline FOUR\ninserted\n";

    const hunks = computeDiffHunks(original, modified);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toMatchObject({
      oldStart: 2,
      oldCount: 1,
      newStart: 2,
      newCount: 1,
      header: "@@ -2,1 +2,1 @@",
      removedLines: ["line 2"],
      addedLines: ["line TWO"],
    });
    expect(hunks[1]).toMatchObject({
      oldStart: 4,
      oldCount: 2,
      newStart: 4,
      newCount: 2,
      removedLines: ["line 4", "line 5"],
      addedLines: ["line FOUR", "inserted"],
    });
  });

  it("handles pure insertions and pure deletions with zero counts", () => {
    const inserted = computeDiffHunks("a\nc\n", "a\nb\nc\n");
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      oldStart: 1,
      oldCount: 0,
      newStart: 2,
      newCount: 1,
    });

    const deleted = computeDiffHunks("a\nb\nc\n", "a\nc\n");
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toMatchObject({
      oldStart: 2,
      oldCount: 1,
      newStart: 1,
      newCount: 0,
    });
  });

  it("keeps scattered edits in a long file as separate tight hunks", () => {
    const lines = Array.from({ length: 600 }, (_, i) => `const v${i} = ${i};`);
    const original = `${lines.join("\n")}\n`;
    const edited = [...lines];
    edited[4] = "const v4 = 99;";
    edited[590] = "const v590 = 99;";
    const modified = `${edited.join("\n")}\n`;

    const hunks = computeDiffHunks(original, modified);

    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toMatchObject({ oldStart: 5, oldCount: 1, newCount: 1 });
    expect(hunks[1]).toMatchObject({ oldStart: 591, oldCount: 1, newCount: 1 });
  });

  it("applying the hunks rebuilds the modified file for random edits", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let round = 0; round < 200; round++) {
      const alphabet = ["a", "b", "c", "d"];
      const original = Array.from(
        { length: Math.floor(random() * 30) },
        () => alphabet[Math.floor(random() * alphabet.length)],
      );
      const modified = original.flatMap((line) => {
        const roll = random();
        if (roll < 0.15) return [];
        if (roll < 0.3) return [line, alphabet[Math.floor(random() * 4)]];
        return [line];
      });
      const originalText = original.length ? `${original.join("\n")}\n` : "";
      const modifiedText = modified.length ? `${modified.join("\n")}\n` : "";

      const hunks = computeDiffHunks(originalText, modifiedText);
      const rebuilt: string[] = [];
      let cursor = 0;
      for (const hunk of hunks) {
        const start = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1;
        rebuilt.push(...original.slice(cursor, start), ...hunk.addedLines);
        cursor = start + hunk.oldCount;
      }
      rebuilt.push(...original.slice(cursor));

      expect(rebuilt).toEqual(modified);
    }
  });

  it("formats semantic role labels cleanly", () => {
    expect(impactRoleLabel("backend")).toBe("Backend & Data");
    expect(impactRoleLabel("api_service")).toBe("API & Services");
    expect(impactRoleLabel("ui")).toBe("UI & Views");
  });
});
