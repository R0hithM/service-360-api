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
    const repo = dbConfig.getRepository(DocumentSnapshot);
    const latest = await this.getLatestSnapshot(
      input.organizationId,
      input.documentType,
      input.documentId,
    );
    const nextVersion = (latest?.version ?? 0) + 1;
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
