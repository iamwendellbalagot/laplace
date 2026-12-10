// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewHeaderBar } from "./ReviewHeaderBar";

afterEach(cleanup);

function renderHeader(
  overrides: Partial<Parameters<typeof ReviewHeaderBar>[0]>,
) {
  const handlers = {
    onSelectScope: vi.fn(),
    onSelectPR: vi.fn(),
    onClearCompare: vi.fn(),
    onRunDiffLens: vi.fn(),
    onCancelDiffLens: vi.fn(),
    onOpenCodeReview: vi.fn(),
    onCopySummary: vi.fn(),
    onRefresh: vi.fn(),
  };
  render(
    <ReviewHeaderBar
      scopeMode="head"
      prSelected={false}
      compareRange={null}
      fileCount={2}
      totalAdded={3}
      totalRemoved={1}
      loading={false}
      actionPending={false}
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}

const commitRange = {
  baseRef: "a".repeat(40),
  headRef: "b".repeat(40),
  label: "bbbbbbbb (Add scanner)",
};

describe("ReviewHeaderBar Gen-Lens scan", () => {
  it("is hidden in Working Tree and Checkpoint scopes", () => {
    renderHeader({ scopeMode: "head" });
    expect(screen.queryByRole("button", { name: /Gen-Lens Scan/ })).toBeNull();

    cleanup();
    renderHeader({ scopeMode: "last_review" });
    expect(screen.queryByRole("button", { name: /Gen-Lens Scan/ })).toBeNull();
  });

  it("is available only when inspecting a commit", () => {
    const handlers = renderHeader({
      scopeMode: "history",
      compareRange: commitRange,
    });

    fireEvent.click(screen.getByRole("button", { name: /Gen-Lens Scan/ }));
    expect(handlers.onRunDiffLens).toHaveBeenCalledTimes(1);
  });

  it("shows Stop Lens while a scan runs, even outside a commit", () => {
    const handlers = renderHeader({
      batchLensProgress: { running: true, completed: 0, total: 2 },
    });

    fireEvent.click(screen.getByRole("button", { name: "Stop Lens" }));
    expect(handlers.onCancelDiffLens).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Gen-Lens Scan/ })).toBeNull();
  });
});

describe("ReviewHeaderBar scope tabs", () => {
  it("selects AI Review and clears Working Tree while the AI view is open", () => {
    renderHeader({ codeReviewActive: true });

    expect(
      screen
        .getByRole("tab", { name: /AI Review/ })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      screen
        .getByRole("tab", { name: /Working Tree/ })
        .getAttribute("aria-selected"),
    ).toBe("false");
  });

  it("opens the AI Review view from its tab", () => {
    const handlers = renderHeader({});

    fireEvent.click(screen.getByRole("tab", { name: /AI Review/ }));
    expect(handlers.onOpenCodeReview).toHaveBeenCalledTimes(1);
  });

  it("keeps Working Tree selected when no AI or PR view is open", () => {
    renderHeader({});

    expect(
      screen
        .getByRole("tab", { name: /Working Tree/ })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      screen
        .getByRole("tab", { name: /AI Review/ })
        .getAttribute("aria-selected"),
    ).toBe("false");
  });
});
