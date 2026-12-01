import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { LessThan } from 'typeorm';
import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { DocumentPdfCache } from '../../models/entities/document-pdf-cache';
import { unixSeconds } from '../../utils/unix-time';
import { GenerateDocumentPdfInput } from './document-pdf.schema';

const PDF_CACHE_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const CACHE_DIR = path.resolve(process.cwd(), '.cache', 'pdf');

@Service()
export class DocumentPdfService {
  private ensureCacheDir(): void {
    if (!fs.existsSync(CACHE_DIR)) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
    }
  }

  private computeContentHash(organizationId: string, input: GenerateDocumentPdfInput): string {
    return crypto
      .createHash('sha256')
      .update(
        JSON.stringify([
          organizationId,
          input.documentType,
          input.documentId,
          input.documentVersion,
          input.templateName,
          input.templateVersion,
          input.html,
        ]),
      )
      .digest('hex');
  }

  public async purgeExpiredCache(): Promise<number> {
    const now = unixSeconds();
    const repo = dbConfig.getRepository(DocumentPdfCache);
    const expired = await repo.find({ where: { expiresAt: LessThan(now) }, take: 100 });
    if (expired.length === 0) return 0;

    for (const row of expired) {
      const filePath = path.join(CACHE_DIR, row.storageKey);
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // best effort temp file removal
        }
      }
    }
    await repo.remove(expired);
    return expired.length;
  }

  public async invalidateDocumentCache(
    organizationId: string,
    documentType: 'sales_invoice' | 'purchase_invoice' | 'quotation',
    documentId: string,
  ): Promise<number> {
    const repo = dbConfig.getRepository(DocumentPdfCache);
    const rows = await repo.find({
      where: { organizationId, documentType, documentId },
    });
    if (rows.length === 0) return 0;

    for (const row of rows) {
      const filePath = path.join(CACHE_DIR, row.storageKey);
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // best effort temp file removal
        }
      }
    }
    await repo.remove(rows);
    return rows.length;
  }

  public async generateOrGetCachedPdf(
    organizationId: string,
    input: GenerateDocumentPdfInput & { snapshotId?: string | null },
  ): Promise<{ buffer: Buffer; cacheHit: boolean }> {
    const now = unixSeconds();
    const contentHash = this.computeContentHash(organizationId, input);
    const repo = dbConfig.getRepository(DocumentPdfCache);

    const existing = await repo.findOne({
      where: {
        organizationId,
        documentType: input.documentType,
        documentId: input.documentId,
        templateName: input.templateName,
        templateVersion: input.templateVersion,
        contentHash,
      },
      order: { createdDate: 'DESC' },
    });

    if (existing && existing.expiresAt > now) {
      const cachedPath = path.join(CACHE_DIR, existing.storageKey);
      if (fs.existsSync(cachedPath)) {
        return { buffer: fs.readFileSync(cachedPath), cacheHit: true };
      }
    }

    const puppeteerModule = await import('puppeteer');
    const browser = await puppeteerModule.default.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    let pdfBuffer: Buffer;
    try {
      const page = await browser.newPage();
      await page.setContent(input.html, { waitUntil: 'load' });
      const raw = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '12mm', right: '12mm', bottom: '12mm', left: '12mm' },
      });
      pdfBuffer = Buffer.from(raw);
    } finally {
      await browser.close();
    }

    try {
      this.ensureCacheDir();
      const storageKey = `${crypto.randomUUID()}.pdf`;
      fs.writeFileSync(path.join(CACHE_DIR, storageKey), pdfBuffer);
      const entry = repo.create({
        organizationId,
        snapshotId: input.snapshotId ?? null,
        documentType: input.documentType,
        documentId: input.documentId,
        documentVersion: input.documentVersion,
        templateName: input.templateName,
        templateVersion: input.templateVersion,
        contentHash,
        storageKey,
        expiresAt: now + PDF_CACHE_TTL_SECONDS,
        createdDate: now,
      });
      await repo.save(entry);
      void this.purgeExpiredCache().catch(() => {});
    } catch {
      // Cache write failure must not fail the PDF download
    }

    return { buffer: pdfBuffer, cacheHit: false };
  }
}
