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
const MAX_CONCURRENT_PDF_RENDERS = 2;

const PRIVATE_HOST_REGEX =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[?::1\]?|172\.(1[6-9]|2\d|3[0-1])\.|.*\.local$|.*\.internal$)/i;

/**
 * Strips executable scripts, embeds, and inline event handlers before HTML is
 * fed into headless Chromium for static invoice/quotation PDF rendering.
 */
export function sanitizePdfHtml(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>|<iframe\b[^>]*\/?>/gi, '')
    .replace(/<(object|embed)\b[^>]*>[\s\S]*?<\/\1>|<(object|embed)\b[^>]*\/?>/gi, '')
    .replace(/<link\b[^>]*rel\s*=\s*["']?import["']?[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '')
    .replace(/\ssrcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*["']\s*(?:javascript:|vbscript:|data\s*:\s*text\/html)[^"']*["']/gi, '$1="#"')
    .replace(/url\(\s*["']?\s*(?:javascript|vbscript):[^)]*\)/gi, 'url(about:blank)')
    .replace(/expression\s*\([^)]*\)/gi, 'none');
}

/**
 * Permits inline data/blob URLs and public HTTPS/HTTP hosts while blocking
 * local loopback, cloud metadata, private LAN ranges, and file:// schemes.
 */
export function isAllowedPuppeteerUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  if (
    trimmed === 'about:blank' ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:')
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (!parsed.hostname || PRIVATE_HOST_REGEX.test(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

@Service()
export class DocumentPdfService {
  private activeRenders = 0;
  private renderWaitQueue: Array<() => void> = [];

  private async withRenderSlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeRenders >= MAX_CONCURRENT_PDF_RENDERS) {
      await new Promise<void>((resolve) => {
        this.renderWaitQueue.push(resolve);
      });
    }
    this.activeRenders += 1;
    try {
      return await task();
    } finally {
      this.activeRenders -= 1;
      const next = this.renderWaitQueue.shift();
      if (next) next();
    }
  }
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
    const sanitizedHtml = sanitizePdfHtml(input.html);
    const contentHash = this.computeContentHash(organizationId, { ...input, html: sanitizedHtml });
    const repo = dbConfig.getRepository(DocumentPdfCache);

    const matchingRows = await repo.find({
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

    const staleRows: DocumentPdfCache[] = [];
    for (const row of matchingRows) {
      const cachedPath = path.join(CACHE_DIR, row.storageKey);
      if (row.expiresAt > now && fs.existsSync(cachedPath)) {
        if (staleRows.length > 0) {
          void repo.remove(staleRows).catch(() => {});
        }
        return { buffer: fs.readFileSync(cachedPath), cacheHit: true };
      }
      if (fs.existsSync(cachedPath)) {
        try {
          fs.unlinkSync(cachedPath);
        } catch {
          // best effort cleanup of expired cached file
        }
      }
      staleRows.push(row);
    }

    if (staleRows.length > 0) {
      try {
        await repo.remove(staleRows);
      } catch {
        // best effort cleanup of orphaned/expired metadata rows
      }
    }

    const pdfBuffer = await this.withRenderSlot(async () => {
      const puppeteerModule = await import('puppeteer');
      const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH?.trim() || undefined;
      const browser = await puppeteerModule.default.launch({
        headless: true,
        executablePath,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });

      try {
        const isPosTemplate = input.templateName === 'pos-thermal-receipt';
        const page = await browser.newPage();
        await page.setViewport(
          isPosTemplate
            ? { width: 420, height: 900, deviceScaleFactor: 2 }
            : { width: 1024, height: 1448, deviceScaleFactor: 2 },
        );
        await page.emulateMediaType('print');
        await page.setJavaScriptEnabled(false);
        await page.setRequestInterception(true);
        page.on('request', (request) => {
          if (isAllowedPuppeteerUrl(request.url())) {
            void request.continue().catch(() => {});
          } else {
            void request.abort('blockedbyclient').catch(() => {});
          }
        });
        await page.setContent(sanitizedHtml, { waitUntil: 'load', timeout: 15000 });
        const raw = await page.pdf({
          format: isPosTemplate ? undefined : 'A4',
          preferCSSPageSize: true,
          printBackground: true,
          margin: isPosTemplate
            ? { top: '2mm', right: '2mm', bottom: '2mm', left: '2mm' }
            : { top: '6mm', right: '6mm', bottom: '6mm', left: '6mm' },
        });
        return Buffer.from(raw);
      } finally {
        await browser.close();
      }
    });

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
