import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CloseWindowConfirmModal } from "./CloseWindowConfirmModal";

describe("CloseWindowConfirmModal", () => {
  const base = {
    open: true,
    projectName: "laplace",
    projectPath: "/projects/laplace",
    saving: false,
    onCancel: vi.fn(),
    onConfirmClose: vi.fn(),
    onKeepChanges: vi.fn(),
    onDiscard: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
    };
  });

  it("renders clean workspace confirmation and triggers Close window or Cancel", () => {
    render(<CloseWindowConfirmModal {...base} dirtyPaths={[]} />);

    expect(screen.getByText("WIN // CLOSE WORKSPACE")).toBeTruthy();
    expect(screen.getByText("Close laplace?")).toBeTruthy();
    expect(screen.getByText("/projects/laplace")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(base.onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Close window" }));
    expect(base.onConfirmClose).toHaveBeenCalledTimes(1);
  });

  it("renders unsaved-buffers warning when dirty files exist", () => {
    render(
      <CloseWindowConfirmModal
        {...base}
        dirtyPaths={["src/App.tsx", "src/styles.css"]}
      />,
    );

    expect(screen.getByText("SYS-WARN // UNSAVED BUFFERS")).toBeTruthy();
    expect(screen.getByText("src/App.tsx")).toBeTruthy();
    expect(screen.getByText("src/styles.css")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Keep changes" }));
    expect(base.onKeepChanges).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(base.onDiscard).toHaveBeenCalledTimes(1);
  });

  it("ignores Escape cancel while saving", () => {
    render(<CloseWindowConfirmModal {...base} saving dirtyPaths={[]} />);
    const dialog = document.querySelector("dialog.close-window-modal")!;
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(base.onCancel).not.toHaveBeenCalled();
  });
});
