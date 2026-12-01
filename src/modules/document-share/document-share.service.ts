import crypto from 'crypto';
import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { DocumentSnapshot, SnapshotDocumentType } from '../../models/entities/document-snapshot';
import { DocumentShareToken } from '../../models/entities/document-share-token';
import { unixSeconds } from '../../utils/unix-time';
import { DocumentPdfService } from '../document-pdf/document-pdf.service';
import { DocumentSnapshotsService } from '../document-snapshots/document-snapshots.service';
import { CreateDocumentShareInput } from './document-share.schema';

export function hashShareToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export interface ShareTokenMetadataDto {
  tokenId: string;
  documentType: SnapshotDocumentType;
  documentId: string;
  snapshotId: string;
  expiresAt: number;
  revokedAt: number | null;
  createdDate: number;
  isActive: boolean;
}

@Service()
export class DocumentShareService {
  constructor(
    private readonly snapshotsService: DocumentSnapshotsService,
    private readonly pdfService: DocumentPdfService,
  ) {}

  public async createShareLink(
    organizationId: string,
    userId: string | null,
    input: CreateDocumentShareInput,
  ): Promise<{
    tokenId: string;
    token: string;
    snapshotId: string;
    snapshotVersion: number;
    expiresAt: number;
  }> {
    const now = unixSeconds();
    const documentDataWithHtml: Record<string, unknown> = {
      ...input.documentData,
      documentNumber: input.documentNumber || input.documentData.documentNumber || input.documentId,
      renderedHtml: input.html,
    };

    const latest = await this.snapshotsService.getLatestSnapshot(
      organizationId,
      input.documentType,
      input.documentId,
    );

    const sameSnapshot =
      latest &&
      latest.templateName === input.templateName &&
      latest.templateVersion === input.templateVersion &&
      latest.documentDataJson?.renderedHtml === input.html;

    const snapshot = sameSnapshot
      ? latest
      : await this.snapshotsService.createSnapshot({
          organizationId,
          documentType: input.documentType,
          documentId: input.documentId,
          templateName: input.templateName,
          templateVersion: input.templateVersion,
          brandingSnapshotJson: input.brandingSnapshot,
          documentDataJson: documentDataWithHtml,
        });

    if (!sameSnapshot) {
      await this.pdfService.invalidateDocumentCache(
        organizationId,
        input.documentType,
        input.documentId,
      );
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashShareToken(rawToken);
    const expiresAt = now + input.expiresInDays * 24 * 60 * 60;

    const repo = dbConfig.getRepository(DocumentShareToken);
    const row = repo.create({
      organizationId,
      documentType: input.documentType,
      documentId: input.documentId,
      snapshotId: snapshot.snapshotId,
      tokenHash,
      expiresAt,
      revokedAt: null,
      createdBy: userId,
      createdDate: now,
    });
    const saved = await repo.save(row);

    return {
      tokenId: saved.tokenId,
      token: rawToken,
      snapshotId: snapshot.snapshotId,
      snapshotVersion: snapshot.version,
      expiresAt,
    };
  }

  public async listShareLinks(
    organizationId: string,
    documentType: SnapshotDocumentType,
    documentId: string,
  ): Promise<ShareTokenMetadataDto[]> {
    const now = unixSeconds();
    const rows = await dbConfig.getRepository(DocumentShareToken).find({
      where: { organizationId, documentType, documentId },
      order: { createdDate: 'DESC' },
      take: 20,
    });
    return rows.map((r) => ({
      tokenId: r.tokenId,
      documentType: r.documentType,
      documentId: r.documentId,
      snapshotId: r.snapshotId,
      expiresAt: r.expiresAt,
      revokedAt: r.revokedAt,
      createdDate: r.createdDate,
      isActive: r.revokedAt === null && r.expiresAt > now,
    }));
  }

  public async revokeShareLink(organizationId: string, tokenId: string): Promise<void> {
    const repo = dbConfig.getRepository(DocumentShareToken);
    const row = await repo.findOne({ where: { organizationId, tokenId } });
    if (!row) {
      throw new ApiError('DocumentShare.revoke', 'Share link not found.');
    }
    if (row.revokedAt === null) {
      row.revokedAt = unixSeconds();
      await repo.save(row);
    }
  }

  public async resolvePublicPdf(rawToken: string): Promise<{
    buffer: Buffer;
    cacheHit: boolean;
    filename: string;
  }> {
    const tokenHash = hashShareToken(rawToken.trim());
    const now = unixSeconds();

    const tokenRow = await dbConfig
      .getRepository(DocumentShareToken)
      .findOne({ where: { tokenHash } });
    if (!tokenRow) {
      throw new ApiError('PublicDocument.resolve', 'Document link is invalid or not found.');
    }
    if (tokenRow.revokedAt !== null) {
      throw new ApiError('PublicDocument.resolve', 'This document link has been revoked.');
    }
    if (tokenRow.expiresAt <= now) {
      throw new ApiError('PublicDocument.resolve', 'This document link has expired.');
    }

    const snapshot = await dbConfig
      .getRepository(DocumentSnapshot)
      .findOne({ where: { snapshotId: tokenRow.snapshotId, organizationId: tokenRow.organizationId } });
    if (!snapshot) {
      throw new ApiError('PublicDocument.resolve', 'Document snapshot not found.');
    }

    const html = String(snapshot.documentDataJson?.renderedHtml || '');
    if (!html) {
      throw new ApiError('PublicDocument.resolve', 'Snapshot HTML is unavailable.');
    }

    const docNumber = String(snapshot.documentDataJson?.documentNumber || snapshot.documentId);
    const filename = `${docNumber.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`;

    const { buffer, cacheHit } = await this.pdfService.generateOrGetCachedPdf(
      snapshot.organizationId,
      {
        documentType: snapshot.documentType,
        documentId: snapshot.documentId,
        documentVersion: snapshot.version,
        templateName: snapshot.templateName,
        templateVersion: snapshot.templateVersion,
        filename,
        html,
        snapshotId: snapshot.snapshotId,
      },
    );

    return { buffer, cacheHit, filename };
  }
}
