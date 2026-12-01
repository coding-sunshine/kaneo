/** How the Library can show a file without downloading it. */
export type PreviewKind = "image" | "pdf" | "none";

// The image types the API serves inline (`SAFE_INLINE_ASSET_TYPES`). Any
// other type arrives as a download, so an <img> could not show it.
const INLINE_IMAGES = new Set([
  "image/apng",
  "image/avif",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export function previewKind(mimeType: string): PreviewKind {
  const type = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  if (INLINE_IMAGES.has(type)) return "image";
  if (type === "application/pdf") return "pdf";
  return "none";
}

/** Thumbnails are the full upload, so only small images get one. */
export const THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;
