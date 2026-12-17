import { CorsOptions } from 'cors';
import { env, isDevelopment } from '../config/env';
import { logger } from '../utils/logger';

export const corsConfig: CorsOptions = {
  origin: env.UI_URL,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
  exposedHeaders: ['X-Request-Id'],
  credentials: true,
  maxAge: 86400, // 24 hours
};

if (isDevelopment()) {
  logger.info(`CORS origins: ${env.UI_URL.join(', ')}`);
}
