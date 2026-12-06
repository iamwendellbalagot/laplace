import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RookAutoApproveModal } from "./RookAutoApproveModal";

describe("RookAutoApproveModal", () => {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
    };
  });

  it("opens as a native anime-modal dialog and wires Confirm / Cancel", () => {
    render(
      <RookAutoApproveModal open onCancel={onCancel} onConfirm={onConfirm} />,
    );

    const dialog = document.querySelector(
      "dialog.anime-modal.rook-auto-approve-dialog",
    );
    expect(dialog).not.toBeNull();
    expect(dialog?.hasAttribute("open")).toBe(true);
    expect(screen.getByText("ROOK-BUILD // SAFETY PROTOCOL")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Enable Auto-Approve" }),
    );
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("disables actions and prevents Escape close while pending", () => {
    render(
      <RookAutoApproveModal
        open
        pending
        error="Failed to persist setting"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByRole("alert").textContent).toBe(
      "Failed to persist setting",
    );
    const dialog = document.querySelector("dialog.rook-auto-approve-dialog")!;
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(onCancel).not.toHaveBeenCalled();

    const confirmBtn = screen.getByRole("button", {
      name: "Enabling…",
    }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
  });
});
