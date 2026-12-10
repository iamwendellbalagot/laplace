import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  FileEntryIcon,
  classifyFileIcon,
  fileIconBadge,
  resolveFileIconStyle,
} from "./file-icons";

describe("classifyFileIcon", () => {
  it("maps extensions and compound names to categories", () => {
    expect(classifyFileIcon("App.tsx", "file")).toBe("code");
    expect(classifyFileIcon("App.test.tsx", "file")).toBe("test");
    expect(classifyFileIcon("Cargo.lock", "file")).toBe("lock");
    expect(classifyFileIcon("pnpm-lock.yaml", "file")).toBe("lock");
    expect(classifyFileIcon("Dockerfile", "file")).toBe("config");
    expect(classifyFileIcon(".env.local", "file")).toBe("config");
    expect(classifyFileIcon("settings.json", "file")).toBe("data");
    expect(classifyFileIcon("notes.md", "file")).toBe("doc");
    expect(classifyFileIcon("logo.PNG", "file")).toBe("image");
    expect(classifyFileIcon("LICENSE", "file")).toBe("file");
  });

  it("treats directories and symlinks by kind, not name", () => {
    expect(classifyFileIcon("app.test.ts", "directory")).toBe("folder");
    expect(classifyFileIcon("link.ts", "symlink")).toBe("symlink");
  });
});

describe("fileIconBadge", () => {
  it("uses up to three extension characters", () => {
    expect(fileIconBadge("main.rs", "file")).toBe("RS");
    expect(fileIconBadge("App.test.tsx", "file")).toBe("TSX");
    expect(fileIconBadge("src", "directory")).toBe("DIR");
    expect(fileIconBadge(".gitignore", "file")).toBe("GIT");
  });
});

describe("resolveFileIconStyle", () => {
  it("falls back to mono for missing or unknown values", () => {
    expect(resolveFileIconStyle(undefined)).toBe("mono");
    expect(resolveFileIconStyle("emoji")).toBe("mono");
    expect(resolveFileIconStyle("pixel")).toBe("pixel");
  });
});

describe("FileEntryIcon", () => {
  it("keeps the minimal triangle and dot glyphs", () => {
    const { container, rerender } = render(
      <FileEntryIcon iconStyle="minimal" kind="directory" name="src" />,
    );
    expect(container.textContent).toBe("▸");
    rerender(
      <FileEntryIcon
        iconStyle="minimal"
        kind="directory"
        name="src"
        expanded
      />,
    );
    expect(container.textContent).toBe("▾");
    rerender(<FileEntryIcon iconStyle="minimal" kind="file" name="a.ts" />);
    expect(container.textContent).toBe("·");
  });

  it("renders an svg for line styles and a badge for badge style", () => {
    const { container, rerender } = render(
      <FileEntryIcon iconStyle="pixel" kind="file" name="a.ts" />,
    );
    const svg = container.querySelector("svg.explorer-icon-glyph");
    expect(svg?.getAttribute("shape-rendering")).toBe("crispEdges");

    rerender(<FileEntryIcon iconStyle="badge" kind="file" name="a.ts" />);
    expect(container.querySelector(".explorer-icon-badge")?.textContent).toBe(
      "TS",
    );
  });
});
