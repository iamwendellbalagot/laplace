import type { RookPromptImage } from "../../services/contracts";

export const ROOK_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;
export const ROOK_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const ROOK_IMAGE_MAX_COUNT = 4;

export function validateImageFile(file: File): string | null {
  if (!(ROOK_IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) {
    return `${file.name || "This file"} is not a PNG, JPEG, GIF, or WebP image.`;
  }
  if (file.size > ROOK_IMAGE_MAX_BYTES) {
    return `${file.name || "This image"} is larger than 5 MiB.`;
  }
  return null;
}

/** Image files on a clipboard or drag payload. Pasted screenshots arrive as file items. */
export function clipboardImageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const fromItems = Array.from(data.items ?? [])
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
  const files = fromItems.length > 0 ? fromItems : Array.from(data.files ?? []);
  return files.filter((file) =>
    (ROOK_IMAGE_MIME_TYPES as readonly string[]).includes(file.type),
  );
}

export function readPromptImage(file: File): Promise<RookPromptImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      if (comma < 0) {
        reject(new Error("The image could not be read."));
        return;
      }
      resolve({
        name: file.name || "pasted-image",
        mimeType: file.type,
        data: result.slice(comma + 1),
      });
    };
    reader.onerror = () => reject(new Error("The image could not be read."));
    reader.readAsDataURL(file);
  });
}

export function promptImageSrc(image: RookPromptImage): string {
  return `data:${image.mimeType};base64,${image.data}`;
}
