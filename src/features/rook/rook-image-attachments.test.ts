import { describe, expect, it } from "vitest";
import {
  clipboardImageFiles,
  promptImageSrc,
  readPromptImage,
  ROOK_IMAGE_MAX_BYTES,
  validateImageFile,
} from "./rook-image-attachments";

describe("rook image attachments", () => {
  it("accepts supported images up to 5 MiB and rejects others", () => {
    expect(
      validateImageFile(new File(["x"], "shot.png", { type: "image/png" })),
    ).toBeNull();
    expect(
      validateImageFile(
        new File(["x"], "doc.pdf", { type: "application/pdf" }),
      ),
    ).toMatch(/not a PNG/);
    const large = new File(
      [new Uint8Array(ROOK_IMAGE_MAX_BYTES + 1)],
      "big.png",
      {
        type: "image/png",
      },
    );
    expect(validateImageFile(large)).toMatch(/larger than 5 MiB/);
  });

  it("keeps only image files from a pasted clipboard", () => {
    const image = new File(["x"], "shot.png", { type: "image/png" });
    const text = new File(["x"], "notes.txt", { type: "text/plain" });
    const data = { items: [], files: [image, text] } as unknown as DataTransfer;
    expect(clipboardImageFiles(data)).toEqual([image]);
    expect(clipboardImageFiles(null)).toEqual([]);
  });

  it("reads a file as base64 without a data-URL prefix", async () => {
    const file = new File([new Uint8Array([137, 80, 78, 71])], "pixel.png", {
      type: "image/png",
    });
    const image = await readPromptImage(file);
    expect(image).toEqual({
      name: "pixel.png",
      mimeType: "image/png",
      data: "iVBORw==",
    });
    expect(promptImageSrc(image)).toBe("data:image/png;base64,iVBORw==");
  });
});
