/**
 * Abstraction over object storage so the media module does not depend on a
 * specific vendor. The R2 implementation lives in r2.storage.ts; another
 * S3-compatible provider (or an in-memory one for tests) can be swapped in.
 */
export interface PutObjectParams {
  key: string;
  body: Buffer;
  contentType: string;
  cacheControl?: string;
}

export interface StorageProvider {
  putObject(params: PutObjectParams): Promise<void>;
  deleteObject(key: string): Promise<void>;
  /** Absolute public URL at which the object can be fetched. */
  getPublicUrl(key: string): string;
}
