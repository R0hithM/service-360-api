import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { DocumentSnapshot, SnapshotDocumentType } from '../../models/entities/document-snapshot';
import { unixSeconds } from '../../utils/unix-time';

export interface CreateDocumentSnapshotInput {
  organizationId: string;
  documentType: SnapshotDocumentType;
  documentId: string;
  templateName: string;
  templateVersion: string;
  brandingSnapshotJson: Record<string, unknown>;
  documentDataJson: Record<string, unknown>;
}

@Service()
export class DocumentSnapshotsService {
  public async createSnapshot(input: CreateDocumentSnapshotInput): Promise<DocumentSnapshot> {
    return dbConfig.transaction(async (manager) => {
      const lockKey = `${input.organizationId}:${input.documentType}:${input.documentId}`;
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);

      const rows = (await manager.query(
        `SELECT COALESCE(MAX(version), 0) AS max_version
         FROM document_snapshots
         WHERE organization_id = $1 AND document_type = $2 AND document_id = $3`,
        [input.organizationId, input.documentType, input.documentId],
      )) as Array<{ max_version: string | number }>;

      const nextVersion = Number(rows[0]?.max_version ?? 0) + 1;
      const repo = manager.getRepository(DocumentSnapshot);
      const entity = repo.create({
        organizationId: input.organizationId,
        documentType: input.documentType,
        documentId: input.documentId,
        version: nextVersion,
        templateName: input.templateName,
        templateVersion: input.templateVersion,
        brandingSnapshotJson: input.brandingSnapshotJson,
        documentDataJson: input.documentDataJson,
        createdDate: unixSeconds(),
      });
      return repo.save(entity);
    });
  }

  public async getLatestSnapshot(
    organizationId: string,
    documentType: SnapshotDocumentType,
    documentId: string,
  ): Promise<DocumentSnapshot | null> {
    return dbConfig.getRepository(DocumentSnapshot).findOne({
      where: { organizationId, documentType, documentId },
      order: { version: 'DESC' },
    });
  }
}
