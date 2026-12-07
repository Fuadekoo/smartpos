import cookieParser from 'cookie-parser';
import cors, { type CorsOptions } from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';
import { env, isProduction, isTest } from './config/env.js';
import { logger } from './config/logger.js';
import { getOpenApiDocument } from './docs/openapi.js';
import { errorHandler, registerErrorTranslator } from './middleware/errorHandler.js';
import { notFoundHandler } from './middleware/notFound.js';
import { apiRateLimiter } from './middleware/rateLimiter.js';
import { requestId } from './middleware/requestId.js';
import { apiRouter } from './routes/index.js';
import { UPLOADS_DIR } from './services/upload.service.js';
import { AppError } from './utils/AppError.js';
import { translatePrismaError } from './utils/prismaErrors.js';

registerErrorTranslator(translatePrismaError);

function buildCorsOptions(): CorsOptions {
  const allowAll = env.CORS_ORIGINS.includes('*');
  return {
    origin(origin, callback) {
      // Non-browser clients (curl, server-to-server, mobile POS terminals) send no Origin.
      if (!origin || allowAll || env.CORS_ORIGINS.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(AppError.forbidden(`Origin ${origin} is not allowed by CORS`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'Idempotency-Key'],
    exposedHeaders: [
      'X-Request-Id',
      'RateLimit',
      'RateLimit-Policy',
      'Content-Disposition',
      'Idempotent-Replayed',
    ],
    maxAge: 600,
  };
}

export function createApp(): Express {
  const app = express();

  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  // --- Security & request plumbing ---------------------------------------
  app.use(requestId);
  app.use(helmet());
  app.use(cors(buildCorsOptions()));
  // Gateway webhooks are verified against the exact bytes received, so they
  // keep a raw body (the JSON parser below then skips them).
  app.use(
    `${env.API_PREFIX}/card-payments/webhooks`,
    express.raw({ type: () => true, limit: '256kb' }),
  );
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: env.JSON_BODY_LIMIT }));
  app.use(cookieParser());

  // --- HTTP access logging -------------------------------------------------
  if (!isTest) {
    morgan.token('id', (req) => (req as express.Request).id);
    const format = isProduction
      ? ':id :remote-addr :method :url :status :res[content-length] - :response-time ms'
      : ':id :method :url :status - :response-time ms';
    app.use(morgan(format, { stream: { write: (line) => logger.info(line.trim()) } }));
  }

  // --- Routes --------------------------------------------------------------
  // Root-level liveness probe for load balancers / container orchestrators.
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Uploaded product images: public (an <img> can't send a token; names are random
  // UUIDs) and never change, so browsers cache them for a year. Outside the rate limit.
  app.use(
    `${env.API_PREFIX}/uploads`,
    express.static(UPLOADS_DIR, {
      index: false,
      dotfiles: 'deny',
      immutable: true,
      maxAge: '365d',
      setHeaders(res) {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      },
    }),
    // A missing file is a 404, not "log in" from the upload routes below.
    (req: Request, _res: Response, next: NextFunction) => {
      next(req.method === 'GET' || req.method === 'HEAD' ? AppError.notFound('File') : undefined);
    },
  );

  app.use(env.API_PREFIX, apiRateLimiter, apiRouter);

  if (env.SWAGGER_ENABLED) {
    app.get('/api/docs.json', (_req, res) => {
      res.json(getOpenApiDocument());
    });
    app.use(
      '/api/docs',
      swaggerUi.serve,
      swaggerUi.setup(getOpenApiDocument(), {
        customSiteTitle: `${env.APP_NAME} – API Docs`,
        swaggerOptions: { persistAuthorization: true },
      }),
    );
  }

  // --- Fallbacks -----------------------------------------------------------
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
