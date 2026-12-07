import { API_BASE } from "@/lib/api/client";

/**
 * Address to load a stored image from. Uploaded images are kept as
 * "/uploads/products/<id>.webp" and served by the API; full http(s) addresses
 * (older products, CSV imports) are used as they are.
 */
export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (path.startsWith("/uploads/")) return `${API_BASE}${path}`;
  return path;
}

export const IMAGE_MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];
/** Accepted by the file picker; HEIC/GIF etc. are converted in `prepareImage` when the browser can decode them. */
export const IMAGE_ACCEPT = "image/*";

/**
 * Shrinks a photo before upload: at most `maxSize` px on the long side, saved
 * as WebP (JPEG where the browser can't encode WebP). A 4 MB phone photo
 * becomes ~100 KB, so uploads are quick and lists load fast.
 */
export async function prepareImage(file: File, maxSize = 1000): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file (JPEG, PNG or WebP).");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    if (ACCEPTED.includes(file.type) && file.size <= IMAGE_MAX_UPLOAD_BYTES) return file;
    throw new Error("This image can't be read. Use a JPEG, PNG or WebP file.");
  }
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't process images.");
  ctx.fillStyle = "#ffffff"; // transparent PNGs get a white background, like on a shelf label
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const encode = (type: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  let blob = await encode("image/webp");
  if (!blob || blob.type !== "image/webp") blob = await encode("image/jpeg");
  if (!blob) throw new Error("This image can't be processed.");
  if (blob.size > IMAGE_MAX_UPLOAD_BYTES) throw new Error("The image is too large (max 3 MB).");
  return blob;
}
