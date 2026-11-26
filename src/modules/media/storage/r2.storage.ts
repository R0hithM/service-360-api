import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Service } from 'typedi';
import { env } from '../../../config/env';
import { ApiError } from '../../../models/api-error';
import { PutObjectParams, StorageProvider } from './storage.provider';

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBaseUrl: string;
}

function readR2Config(): R2Config | null {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_PUBLIC_BASE_URL } =
    env;
  if (
    !R2_ACCOUNT_ID ||
    !R2_ACCESS_KEY_ID ||
    !R2_SECRET_ACCESS_KEY ||
    !R2_BUCKET ||
    !R2_PUBLIC_BASE_URL
  ) {
    return null;
  }
  return {
    accountId: R2_ACCOUNT_ID,
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
    bucket: R2_BUCKET,
    publicBaseUrl: R2_PUBLIC_BASE_URL,
  };
}

/** Cloudflare R2 through its S3-compatible API. The client is created lazily on first use. */
@Service()
export class R2StorageProvider implements StorageProvider {
  private client: S3Client | null = null;
  private config: R2Config | null = null;

  isConfigured(): boolean {
    return readR2Config() !== null;
  }

  private resolve(): { client: S3Client; config: R2Config } {
    if (!this.client || !this.config) {
      const config = readR2Config();
      if (!config) {
        throw new ApiError(
          'Media.notConfigured',
          'File storage is not configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET and R2_PUBLIC_BASE_URL.',
        );
      }
      this.config = config;
      this.client = new S3Client({
        region: 'auto',
        endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
        // Only send/verify checksums when an operation requires them, for
        // compatibility with S3-compatible stores such as R2.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });
    }
    return { client: this.client, config: this.config };
  }

  async putObject({ key, body, contentType, cacheControl }: PutObjectParams): Promise<void> {
    const { client, config } = this.resolve();
    await client.send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.length,
        CacheControl: cacheControl,
      }),
    );
  }

  async deleteObject(key: string): Promise<void> {
    const { client, config } = this.resolve();
    await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
  }

  getPublicUrl(key: string): string {
    const { config } = this.resolve();
    const encodedKey = key.split('/').map(encodeURIComponent).join('/');
    return `${config.publicBaseUrl}/${encodedKey}`;
  }
}
