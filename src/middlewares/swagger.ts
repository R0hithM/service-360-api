import { Application } from 'express';
import swaggerUi from 'swagger-ui-express';
import { isDevelopment } from '../config/env';
import { logger } from '../utils/logger';

/**
 * Mount Swagger UI on the Express app.
 *
 * Uses the `swagger.json` file that `npm run generate:swagger` (tsoa spec)
 * writes into `src/generated/`.  In production this file is committed as
 * part of the build artefact; in development you regenerate it after
 * controller changes.
 */
export function setupSwagger(app: Application): void {
  const swaggerPath = '/api-docs';

  try {
    // We require the generated spec synchronously – if missing, the app still
    // starts but the docs endpoint will 404.
    const swaggerDocument = require('../generated/swagger.json');
    app.use(swaggerPath, swaggerUi.serve, swaggerUi.setup(swaggerDocument));

    logger.info(`Swagger UI mounted at ${swaggerPath}`);
  } catch {
    if (isDevelopment()) {
      logger.warn(
        `Swagger spec not found — run "npm run generate:swagger" to generate it.`,
      );
    } else {
      logger.warn('Swagger spec not found – docs endpoint will return 404');
    }
  }
}
