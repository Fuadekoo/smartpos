import type { Request, Response } from 'express';
import type { ValidatedRequest } from '../middleware/validate.js';
import { productService } from '../services/product.service.js';
import {
  extractRows,
  PRODUCT_COLUMNS,
  productImportService,
} from '../services/productImport.service.js';
import { sendCreated, sendNoContent, sendPaginated, sendSuccess } from '../utils/apiResponse.js';
import { toCsv } from '../utils/csv.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type { idParamSchema } from '../validators/common.validator.js';
import type {
  createPriceSchema,
  createProductSchema,
  exportQuerySchema,
  importQuerySchema,
  listProductsQuerySchema,
  lookupQuerySchema,
  priceParamsSchema,
  priceQuerySchema,
  updatePriceSchema,
  updateProductSchema,
} from '../validators/product.validator.js';

type IdParams = { params: typeof idParamSchema };
type PriceParams = { params: typeof priceParamsSchema };

export const productController = {
  async list(req: ValidatedRequest<{ query: typeof listProductsQuerySchema }>, res: Response) {
    const { items, pagination } = await productService.list(req.query, requireUser(req));
    sendPaginated(res, items, pagination);
  },

  async lookup(req: ValidatedRequest<{ query: typeof lookupQuerySchema }>, res: Response) {
    sendSuccess(res, await productService.lookup(req.query, requireUser(req)));
  },

  async getById(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await productService.getById(req.params.id, requireUser(req)));
  },

  async resolvePrice(
    req: ValidatedRequest<IdParams & { query: typeof priceQuerySchema }>,
    res: Response,
  ) {
    sendSuccess(res, await productService.resolvePrice(req.params.id, req.query, requireUser(req)));
  },

  async create(req: ValidatedRequest<{ body: typeof createProductSchema }>, res: Response) {
    const product = await productService.create(req.body, requireUser(req), getRequestContext(req));
    sendCreated(res, product, 'Product created');
  },

  async update(
    req: ValidatedRequest<IdParams & { body: typeof updateProductSchema }>,
    res: Response,
  ) {
    const product = await productService.update(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, product, { message: 'Product updated' });
  },

  async delete(req: ValidatedRequest<IdParams>, res: Response) {
    const result = await productService.delete(req.params.id, getRequestContext(req));
    sendSuccess(res, result, {
      message:
        result.mode === 'soft'
          ? 'Product archived (it has history and is kept for reports)'
          : 'Product deleted',
    });
  },

  async restore(req: ValidatedRequest<IdParams>, res: Response) {
    const product = await productService.restore(
      req.params.id,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, product, { message: 'Product restored' });
  },

  async listPrices(req: ValidatedRequest<IdParams>, res: Response) {
    sendSuccess(res, await productService.listPrices(req.params.id));
  },

  async createPrice(
    req: ValidatedRequest<IdParams & { body: typeof createPriceSchema }>,
    res: Response,
  ) {
    const price = await productService.createPrice(
      req.params.id,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendCreated(res, price, 'Price created');
  },

  async updatePrice(
    req: ValidatedRequest<PriceParams & { body: typeof updatePriceSchema }>,
    res: Response,
  ) {
    const price = await productService.updatePrice(
      req.params.id,
      req.params.priceId,
      req.body,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, price, { message: 'Price updated' });
  },

  async deletePrice(req: ValidatedRequest<PriceParams>, res: Response) {
    await productService.deletePrice(
      req.params.id,
      req.params.priceId,
      requireUser(req),
      getRequestContext(req),
    );
    sendNoContent(res);
  },

  async import(req: ValidatedRequest<{ query: typeof importQuerySchema }>, res: Response) {
    const result = await productImportService.import(
      extractRows(req.body),
      req.query,
      requireUser(req),
      getRequestContext(req),
    );
    sendSuccess(res, result, {
      statusCode: result.dryRun ? 200 : 201,
      message: result.dryRun ? 'Validation passed; nothing was saved' : 'Products imported',
    });
  },

  importTemplate(_req: Request, res: Response) {
    const example = {
      sku: 'SKU-EXAMPLE',
      barcode: '',
      name: 'Example Product 1L',
      description: '',
      category: 'Beverages > Soft Drinks',
      brand: '',
      unit: 'pcs',
      taxCode: 'VAT',
      purchasePrice: '20.00',
      sellingPrice: '25.00',
      wholesalePrice: '',
      wholesaleMinQty: '',
      minStockLevel: '10',
      reorderQuantity: '',
      trackExpiry: 'false',
      trackBatches: 'false',
      isActive: 'true',
      imageUrl: '',
    };
    res.setHeader('Content-Disposition', 'attachment; filename="product-import-template.csv"');
    res.type('text/csv').send(toCsv(PRODUCT_COLUMNS, [example]));
  },

  async export(req: ValidatedRequest<{ query: typeof exportQuerySchema }>, res: Response) {
    const file = await productImportService.export(req.query, requireUser(req));
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.type(file.contentType).send(file.body);
  },
};
