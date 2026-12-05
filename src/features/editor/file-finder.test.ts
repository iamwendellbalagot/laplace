import { describe, expect, it } from "vitest";
import {
  matchBufferLines,
  matchProjectFiles,
  replaceInText,
} from "./file-finder";

describe("matchProjectFiles", () => {
  it("requires every term and ranks filename matches first", () => {
    const files = [
      "docs/app/readme.md",
      "src/app.tsx",
      "src/utils/app-helper.ts",
    ];
    expect(matchProjectFiles(files, "app").items).toEqual([
      "src/app.tsx",
      "src/utils/app-helper.ts",
      "docs/app/readme.md",
    ]);
    expect(matchProjectFiles(files, "app helper").items).toEqual([
      "src/utils/app-helper.ts",
    ]);
  });
});

describe("matchBufferLines", () => {
  it("returns 1-based lines with the first term's column and length", () => {
    const result = matchBufferLines(
      "const a = 1;\r\nconst Alpha = 2;\nreturn A;",
      "alpha",
    );
    expect(result).toEqual({
      items: [{ line: 2, column: 7, length: 5, text: "const Alpha = 2;" }],
      total: 1,
    });
  });

  it("honors case and whole-word options", () => {
    const text = "alpha Alpha alphabet";
    expect(matchBufferLines(text, "Alpha", { caseSensitive: true }).total).toBe(
      1,
    );
    expect(matchBufferLines(text, "alpha", { wholeWord: true }).total).toBe(2);
  });
});

describe("replaceInText", () => {
  it("replaces matches and keeps line endings", () => {
    expect(
      replaceInText("alpha Alpha\r\nalphabet\n", "alpha", "beta", {
        wholeWord: true,
      }),
    ).toEqual({ content: "beta beta\r\nalphabet\n", count: 2 });
  });
});
