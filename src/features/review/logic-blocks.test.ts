import { describe, expect, it } from "vitest";
import {
  collapseTestBlocks,
  deriveLogicBlocks,
  isTestPath,
} from "./logic-blocks";

describe("deriveLogicBlocks", () => {
  it("returns the declaration that contains a changed line", () => {
    const original = [
      "import x from 'y';",
      "",
      "export function verify(t: string) {",
      "  if (!t) {",
      "    return null;",
      "  }",
      "  return true;",
      "}",
      "",
      "export const other = 1;",
      "",
    ].join("\n");
    const modified = original.replace("return null;", "return false;");

    const blocks = deriveLogicBlocks(original, modified);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      index: 0,
      name: "verify",
      header: "export function verify(t: string) {",
      startLine: 3,
      endLine: 8,
      removedLines: ["    return null;"],
    });
  });

  it("splits a new file into one block per declaration instead of one hunk", () => {
    const modified = [
      "import a from 'a';",
      "",
      "export function one() {",
      "  return 1;",
      "}",
      "",
      "export function two() {",
      "  return 2;",
      "}",
      "",
    ].join("\n");

    const blocks = deriveLogicBlocks("", modified);

    expect(blocks.map((block) => block.name)).toEqual(["one", "two"]);
    expect(blocks.map((block) => [block.startLine, block.endLine])).toEqual([
      [3, 5],
      [7, 9],
    ]);
    expect(blocks.every((block) => block.removedLines.length === 0)).toBe(true);
  });

  it("leaves out import-only and comment-only changes", () => {
    const original = "import a from 'a';\n\nexport const x = 1;\n";
    const modified =
      "import a from 'a';\nimport {\n  b,\n} from 'b';\n\n// note\nexport const x = 1;\n";

    expect(deriveLogicBlocks(original, modified)).toEqual([]);
  });

  it("splits a long declaration at blank-line sections and reports only the changed one", () => {
    const section = (name: string) =>
      Array.from({ length: 30 }, (_, i) => `  const ${name}_${i} = ${i};`).join(
        "\n",
      );
    const build = (changed: number) =>
      [
        "export function big() {",
        section("v0"),
        "",
        section("v1"),
        "",
        section(`v2`).replace("v2_5 = 5;", `v2_5 = ${changed};`),
        "",
        section("v3"),
        "}",
        "",
      ].join("\n");

    const blocks = deriveLogicBlocks(build(5), build(99));

    expect(blocks).toHaveLength(1);
    expect(blocks[0].endLine - blocks[0].startLine).toBeLessThan(40);
    expect(blocks[0].startLine).toBeGreaterThan(1);
  });

  it("attaches a removal to the function it left, not the one below", () => {
    const original =
      'def f():\n    return 1\n    log("x")\ndef g():\n    return 2\n';
    const modified = "def f():\n    return 1\ndef g():\n    return 2\n";

    const blocks = deriveLogicBlocks(original, modified);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      name: "f",
      removedLines: ['    log("x")'],
    });
  });

  it("gives no stop to untouched functions between two distant edits", () => {
    const fns = Array.from(
      { length: 200 },
      (_, i) => `export function fn${i}() {\n  return ${i};\n}\n`,
    );
    const original = fns.join("\n");
    const modified = original
      .replace("return 0;", "return 100;")
      .replace("return 199;", "return 299;");

    const blocks = deriveLogicBlocks(original, modified);

    expect(blocks.map((block) => block.name)).toEqual(["fn0", "fn199"]);
  });

  it("returns a single removal block for a deleted file", () => {
    const blocks = deriveLogicBlocks("export const a = 1;\n", "");

    expect(blocks).toEqual([
      {
        index: 0,
        name: "Removed file",
        header: "export const a = 1;",
        startLine: 1,
        endLine: 1,
        removedLines: ["export const a = 1;"],
        addedCount: 0,
        changedLines: [],
      },
    ]);
  });

  it("attaches Python decorators to the function below them", () => {
    const original =
      "import os\n\n@patch('x')\ndef test_a():\n    assert True\n\ndef test_b():\n    assert True\n";
    const modified = original.replace("assert True", "assert False");

    const blocks = deriveLogicBlocks(original, modified);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      name: "test_a",
      header: "def test_a():",
      startLine: 3,
      endLine: 5,
    });
  });

  it("leaves out Python import changes, even multi-line ones", () => {
    const original = "from a import (\n  b,\n)\n\nx = 1\n";
    const modified = "from a import (\n  b,\n  c,\n)\n\nx = 1\n";

    expect(deriveLogicBlocks(original, modified)).toEqual([]);
  });

  it("leaves out comment-only changes inside real code", () => {
    const original = "x = 1\n";
    const modified = "# note\nx = 1\n";

    expect(deriveLogicBlocks(original, modified)).toEqual([]);
  });

  it("folds a test file into one stop", () => {
    expect(isTestPath("src/tests/test_rest_view.py")).toBe(true);
    expect(isTestPath("src/app/rest_view.py")).toBe(false);

    const blocks = [
      {
        index: 0,
        name: "test_a",
        header: "def test_a():",
        startLine: 3,
        endLine: 5,
        removedLines: ["x"],
        addedCount: 1,
        changedLines: [4],
      },
      {
        index: 1,
        name: "test_b",
        header: "def test_b():",
        startLine: 9,
        endLine: 12,
        removedLines: [],
        addedCount: 1,
        changedLines: [11],
      },
    ];

    expect(collapseTestBlocks(blocks)).toEqual([
      {
        index: 0,
        name: "Test changes",
        header: "def test_a():",
        startLine: 3,
        endLine: 12,
        removedLines: ["x"],
        addedCount: 2,
        changedLines: [4, 11],
      },
    ]);
  });
});
