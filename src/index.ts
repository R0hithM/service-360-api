import 'reflect-metadata';

import app from './app';
import { env } from './config/env';
import { initializeDatabase } from './config/db';
import { logger } from './utils/logger';

async function bootstrap(): Promise<void> {
  try {
    logger.info('Starting Service 360 APIs...');

    // Initialize the database connection
    await initializeDatabase();
    logger.info('Database connected');

    // Start the Express server
    app.listen(env.PORT, () => {
      logger.info(`Server running on http://localhost:${env.PORT}`);
      logger.info(`Swagger docs at http://localhost:${env.PORT}/api-docs`);
    });
  } catch (error) {
    logger.error('Failed to start application', error);
    process.exit(1);
  }
}

bootstrap();
