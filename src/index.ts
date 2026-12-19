import 'reflect-metadata';

import app from './app';
import { Container } from 'typedi';
import { env, isTest } from './config/env';
import { initializeDatabase } from './config/db';
import { logger } from './utils/logger';
import { MEDIA_ORPHAN_SWEEP_INTERVAL_MS } from './modules/media/media.config';
import { MediaService } from './modules/media/media.service';
import { R2StorageProvider } from './modules/media/storage/r2.storage';
import { DocumentPdfService } from './modules/document-pdf/document-pdf.service';
import { startDuePaymentReminderScheduler } from './modules/push/due-payment-reminder.job';

const PDF_CACHE_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** Periodic cleanup of expired temporary PDF cache files. */
function startPdfCacheSweep(): void {
  if (isTest()) return;
  const sweep = async (): Promise<void> => {
    try {
      const purged = await Container.get(DocumentPdfService).purgeExpiredCache();
      if (purged > 0) {
        logger.info(`DocumentPdf: purged ${purged} expired cached PDF(s)`);
      }
    } catch (error) {
      logger.warn('DocumentPdf: cache sweep failed', error instanceof Error ? error.message : error);
    }
  };
  setInterval(sweep, PDF_CACHE_SWEEP_INTERVAL_MS).unref();
}

/** Hourly cleanup of uploads that were never attached to a record. */
function startMediaOrphanSweep(): void {
  if (isTest() || !Container.get(R2StorageProvider).isConfigured()) {
    return;
  }
  const sweep = async (): Promise<void> => {
    try {
      const purged = await Container.get(MediaService).purgeOrphans();
      if (purged > 0) {
        logger.info(`Media: purged ${purged} unattached upload(s)`);
      }
    } catch (error) {
      logger.warn('Media: orphan sweep failed', error instanceof Error ? error.message : error);
    }
  };
  setInterval(sweep, MEDIA_ORPHAN_SWEEP_INTERVAL_MS).unref();
}

async function bootstrap(): Promise<void> {
  try {
    logger.info('Starting Service 360 APIs...');

    // Initialize the database connection
    await initializeDatabase();
    logger.info('Database connected');

    startMediaOrphanSweep();
    startPdfCacheSweep();
    startDuePaymentReminderScheduler();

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
