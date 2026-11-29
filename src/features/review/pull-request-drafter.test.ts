import { describe, expect, it } from "vitest";
import { parsePullRequestDraft } from "./pull-request-drafter";

describe("parsePullRequestDraft", () => {
  it("parses complete title and Markdown description", () => {
    expect(
      parsePullRequestDraft(
        "<title>Improve login</title><description>## Summary\nFix token refresh.\n</description>",
      ),
    ).toEqual({
      title: "Improve login",
      description: "## Summary\nFix token refresh.",
    });
  });

  it("returns description as it streams before closing tag", () => {
    expect(
      parsePullRequestDraft(
        "<title>Improve login</title><description>## Summary\nFix token",
      ),
    ).toEqual({
      title: "Improve login",
      description: "## Summary\nFix token",
    });
  });
});
