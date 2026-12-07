import express, { type Request, type Response, Router } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireAnyPermission } from '../middleware/authorize.js';
import { PRODUCT_IMAGE_MAX_BYTES, PRODUCT_IMAGE_TYPES } from '../constants/uploads.js';
import { uploadService } from '../services/upload.service.js';
import { sendCreated } from '../utils/apiResponse.js';

export const uploadRouter = Router();
uploadRouter.use(authenticate());

// The image is the raw request body. A slightly larger parser limit lets the
// service answer an oversized file with a clear 413 message.
const imageBody = express.raw({
  type: [...PRODUCT_IMAGE_TYPES],
  limit: PRODUCT_IMAGE_MAX_BYTES + 1024,
});

uploadRouter.post(
  '/product-images',
  requireAnyPermission(PERMISSIONS.PRODUCTS_CREATE, PERMISSIONS.PRODUCTS_UPDATE),
  imageBody,
  async (req: Request, res: Response) => {
    sendCreated(res, await uploadService.saveProductImage(req.body), 'Image uploaded');
  },
);

documentRoute({
  method: 'post',
  path: '/uploads/product-images',
  tags: ['Products'],
  summary: 'Upload a product image',
  description:
    'Send the image file itself as the body with Content-Type image/jpeg, image/png or image/webp (max 3 MB). ' +
    "Save the returned `url` as the product's `imageUrl`; the file is served at `/api/v1{url}`. " +
    'Images no product uses are deleted after a day.',
  permissions: [PERMISSIONS.PRODUCTS_CREATE, PERMISSIONS.PRODUCTS_UPDATE],
  response: z.object({
    url: z
      .string()
      .openapi({ example: '/uploads/products/0b6f1c1e-3f7a-4a51-9d0e-2a8c1c2f4f10.webp' }),
    size: z.number().int(),
  }),
  status: 201,
});
