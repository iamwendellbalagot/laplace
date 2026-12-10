import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeDialog } from "./ThemeDialog";

describe("ThemeDialog", () => {
  const onCancel = vi.fn();
  const onApply = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
    };
  });

  it("applies the dropdown choice and disables Apply until it changes", () => {
    render(
      <ThemeDialog
        open
        value="laplace-dark"
        saving={false}
        onCancel={onCancel}
        onApply={onApply}
      />,
    );

    expect(
      document
        .querySelector("dialog.anime-modal.theme-dialog")
        ?.hasAttribute("open"),
    ).toBe(true);
    const apply = screen.getByRole("button", { name: "Apply theme" });
    expect((apply as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "dracula" },
    });
    expect((apply as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(apply);
    expect(onApply).toHaveBeenCalledWith("dracula");
  });

  it("cancels without applying", () => {
    render(
      <ThemeDialog
        open
        value="laplace-dark"
        saving={false}
        onCancel={onCancel}
        onApply={onApply}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
  });
});
