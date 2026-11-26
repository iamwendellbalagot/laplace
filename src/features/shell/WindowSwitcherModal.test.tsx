import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  WindowSwitcherModal,
  type WindowSwitcherItem,
} from "./WindowSwitcherModal";

const sampleItems: WindowSwitcherItem[] = [
  {
    id: "/projects/alpha",
    name: "alpha",
    path: "/projects/alpha",
    branch: "main",
    paneCount: 1,
    tabCount: 2,
    dirtyCount: 0,
    isActive: true,
  },
  {
    id: "/projects/beta",
    name: "beta",
    path: "/projects/beta",
    branch: "dev",
    paneCount: 2,
    tabCount: 3,
    dirtyCount: 1,
    isActive: false,
  },
];

describe("WindowSwitcherModal", () => {
  beforeEach(() => {
    // jsdom does not implement HTMLDialogElement.showModal/close natively;
    // simulate native browser focus-first-button behavior to guard the regression.
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
      const firstButton = this.querySelector<HTMLElement>("button");
      firstButton?.focus();
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
    };
  });

  it("focuses the active window row on open and selects with ArrowDown + Enter without opening folder picker", async () => {
    const onSelectWindow = vi.fn();
    const onOpenNewProject = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <WindowSwitcherModal
        open={true}
        items={sampleItems}
        onOpenChange={onOpenChange}
        onSelectWindow={onSelectWindow}
        onRequestCloseWindow={vi.fn()}
        onOpenNewProject={onOpenNewProject}
      />,
    );

    const alphaRow = screen.getByRole("button", { name: /^alpha/i });
    const betaRow = screen.getByRole("button", { name: /^beta/i });
    expect(document.activeElement).toBe(alphaRow);

    const dialog = alphaRow.closest("dialog")!;
    fireEvent.keyDown(dialog, { key: "ArrowDown" });
    expect(document.activeElement).toBe(betaRow);

    fireEvent.keyDown(dialog, { key: "Enter" });
    expect(onSelectWindow).toHaveBeenCalledWith("/projects/beta");
    expect(onOpenNewProject).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("selects on click and ignores Cmd+C so folder picker is not opened accidentally", () => {
    const onSelectWindow = vi.fn();
    const onOpenNewProject = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <WindowSwitcherModal
        open={true}
        items={sampleItems}
        onOpenChange={onOpenChange}
        onSelectWindow={onSelectWindow}
        onRequestCloseWindow={vi.fn()}
        onOpenNewProject={onOpenNewProject}
      />,
    );

    const betaRow = screen.getByRole("button", { name: /^beta/i });
    const dialog = betaRow.closest("dialog")!;

    fireEvent.keyDown(dialog, { key: "c", metaKey: true });
    expect(onOpenNewProject).not.toHaveBeenCalled();

    fireEvent.click(betaRow);
    expect(onSelectWindow).toHaveBeenCalledWith("/projects/beta");
    expect(onOpenNewProject).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
