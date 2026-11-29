import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectTrustModal } from "./ProjectTrustModal";

const base = {
  open: true,
  projectName: "alpha",
  projectPath: "/projects/alpha",
  pending: false,
  onTrust: vi.fn(),
  onRevokeTrust: vi.fn(),
  onClose: vi.fn(),
};

describe("ProjectTrustModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
    };
  });

  it("offers trust or restricted mode when untrusted", () => {
    render(<ProjectTrustModal {...base} trusted={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Trust project" }));
    expect(base.onTrust).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Restricted mode" }));
    expect(base.onClose).toHaveBeenCalled();
  });

  it("offers revoke when trusted", () => {
    render(<ProjectTrustModal {...base} trusted />);
    fireEvent.click(screen.getByRole("button", { name: "Revoke trust" }));
    expect(base.onRevokeTrust).toHaveBeenCalled();
  });
});
