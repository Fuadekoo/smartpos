/**
 * Uploaded files (product images) stored on disk under DATA_DIR/uploads and
 * served publicly at `${API_PREFIX}/uploads/...`.
 *
 * Products keep the image's path (`/uploads/products/<uuid>.webp`) in imageUrl.
 * Files are never overwritten: a replaced or abandoned image stays until the
 * maintenance job sweeps unreferenced files older than a day.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { LOCAL_PRODUCT_IMAGE, PRODUCT_IMAGE_MAX_BYTES } from '../constants/uploads.js';
import { AppError } from '../utils/AppError.js';

export const UPLOADS_DIR = resolve(env.DATA_DIR, 'uploads');
const PRODUCT_DIR = join(UPLOADS_DIR, 'products');

const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

/** Detects the image type from the file's first bytes; the client's Content-Type is not trusted. */
function detectImageType(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'png';
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'webp';
  return null;
}

export const uploadService = {
  /** Stores a product image and returns the path to save in Product.imageUrl. */
  async saveProductImage(body: unknown): Promise<{ url: string; size: number }> {
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw AppError.badRequest('Send the image file as the request body (JPEG, PNG or WebP)');
    }
    if (body.length > PRODUCT_IMAGE_MAX_BYTES) {
      throw new AppError(413, 'FILE_TOO_LARGE', 'Image must be 3 MB or smaller');
    }
    const ext = detectImageType(body);
    if (!ext) {
      throw AppError.unprocessable(
        'UNSUPPORTED_IMAGE',
        'Only JPEG, PNG and WebP images are allowed',
      );
    }
    await mkdir(PRODUCT_DIR, { recursive: true });
    const name = `${randomUUID()}.${ext}`;
    await writeFile(join(PRODUCT_DIR, name), body, { flag: 'wx' });
    return { url: `/uploads/products/${name}`, size: body.length };
  },

  /**
   * Deletes product images no product refers to, once they are a day old
   * (time to finish the form that uploaded them). Returns how many were removed.
   */
  async sweepOrphanProductImages(referenced: ReadonlySet<string>): Promise<number> {
    let names: string[];
    try {
      names = await readdir(PRODUCT_DIR);
    } catch {
      return 0; // nothing uploaded yet
    }
    let removed = 0;
    const cutoff = Date.now() - ORPHAN_GRACE_MS;
    for (const name of names) {
      const url = `/uploads/products/${name}`;
      if (!LOCAL_PRODUCT_IMAGE.test(url) || referenced.has(url)) continue;
      const file = join(PRODUCT_DIR, name);
      try {
        if ((await stat(file)).mtimeMs > cutoff) continue;
        await unlink(file);
        removed++;
      } catch (error) {
        logger.warn('Could not remove unused product image', { file, error });
      }
    }
    return removed;
  },
};
