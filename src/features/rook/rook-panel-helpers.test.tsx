import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { RookChatTool } from "../../state/rook-store";
import { RookToolRow } from "./rook-panel-helpers";

describe("RookToolRow", () => {
  it("shows running state, elapsed time, and the command while a bash call runs", () => {
    const tool: RookChatTool = {
      id: "b1",
      name: "bash",
      summary: "pnpm test",
      status: "running",
      detail: "$ pnpm test --run",
      startedAt: Date.now() - 4000,
    };
    const { container } = render(<RookToolRow tool={tool} variant="docked" />);

    expect(
      container.querySelector(".rook-tool-activity")?.textContent,
    ).toContain("running");

    fireEvent.click(screen.getByRole("button"));

    expect(screen.getByText("$ pnpm test --run")).toBeTruthy();
    expect(
      container.querySelector(".rook-tool-running-note")?.textContent,
    ).toMatch(/^Running · \d+(\.\d)?s/);
  });

  it("drops the running note once the tool finishes", () => {
    const tool: RookChatTool = {
      id: "b1",
      name: "bash",
      summary: "pnpm test",
      status: "ok",
      detail: "$ pnpm test --run",
      output: "all green",
      durationMs: 1500,
    };
    const { container } = render(<RookToolRow tool={tool} variant="docked" />);

    fireEvent.click(screen.getByRole("button"));

    expect(container.querySelector(".rook-tool-running-note")).toBeNull();
    expect(container.querySelector(".rook-tool-output")?.textContent).toBe(
      "all green",
    );
  });
});
