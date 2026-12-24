import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CopyObjectCommand,
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface S3HeadMetadata {
  contentLength: number;
  contentType?: string;
  eTag?: string;
  versionId?: string;
}

@Injectable()
export class S3StorageService implements OnModuleInit {
  private readonly logger = new Logger(S3StorageService.name);
  private readonly internalClient: S3Client;
  private readonly signingClient: S3Client;
  private readonly bucket: string;
  private readonly storageProvider: string;
  private readonly internalOriginPrefix: string | null;
  private readonly publicPathPrefix: string | null;

  constructor(private readonly configService: ConfigService) {
    this.storageProvider = this.configService.get<string>('STORAGE_PROVIDER', 'minio');
    const region = this.configService.get<string>('S3_REGION', 'us-east-1');
    const internalEndpoint = this.configService.get<string>('S3_ENDPOINT');
    const publicEndpoint = this.configService.get<string>('S3_PUBLIC_ENDPOINT') || internalEndpoint;
    const isRelativePublicProxy = Boolean(publicEndpoint && publicEndpoint.startsWith('/'));
    this.internalOriginPrefix =
      isRelativePublicProxy && internalEndpoint ? internalEndpoint.replace(/\/+$/, '') : null;
    this.publicPathPrefix =
      isRelativePublicProxy && publicEndpoint ? publicEndpoint.replace(/\/+$/, '') : null;
    const forcePathStyle = this.configService.get<boolean>('S3_FORCE_PATH_STYLE', true);
    const accessKeyId = this.configService.get<string>('S3_ACCESS_KEY_ID');
    const secretAccessKey = this.configService.get<string>('S3_SECRET_ACCESS_KEY');

    this.bucket = this.configService.get<string>('S3_BUCKET', 'tenderly-documents');

    const credentials =
      accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined;

    this.internalClient = new S3Client({
      region,
      ...(internalEndpoint ? { endpoint: internalEndpoint } : {}),
      forcePathStyle,
      ...(credentials ? { credentials } : {}),
    });

    const signingEndpoint = isRelativePublicProxy ? internalEndpoint : publicEndpoint;
    this.signingClient = new S3Client({
      region,
      ...(signingEndpoint ? { endpoint: signingEndpoint } : {}),
      forcePathStyle: isRelativePublicProxy ? true : forcePathStyle,
      ...(credentials ? { credentials } : {}),
    });
  }

  private rewritePublicProxyUrl(signedUrl: string): string {
    if (this.internalOriginPrefix && this.publicPathPrefix) {
      if (signedUrl.startsWith(this.internalOriginPrefix)) {
        return `${this.publicPathPrefix}${signedUrl.slice(this.internalOriginPrefix.length)}`;
      }
    }
    return signedUrl;
  }

  getBucket(): string {
    return this.bucket;
  }

  async onModuleInit(): Promise<void> {
    if (this.storageProvider === 'minio') {
      await this.ensureLocalMinioBucket();
    }
  }

  async ensureLocalMinioBucket(): Promise<void> {
    const exists = await this.checkBucketReady();
    if (!exists) {
      try {
        await this.internalClient.send(new CreateBucketCommand({ Bucket: this.bucket }));
        this.logger.log(`Created private MinIO bucket "${this.bucket}"`);
      } catch (err) {
        this.logger.warn(
          { err: err instanceof Error ? err.message : 'MinIO init deferred' },
          `Could not auto-create local MinIO bucket "${this.bucket}" at startup`,
        );
        return;
      }
    }
    try {
      await this.internalClient.send(
        new PutBucketVersioningCommand({
          Bucket: this.bucket,
          VersioningConfiguration: { Status: 'Enabled' },
        }),
      );
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : 'Bucket versioning deferred' },
        `Could not enable versioning on local MinIO bucket "${this.bucket}"`,
      );
    }
  }

  async checkBucketReady(): Promise<boolean> {
    try {
      await this.internalClient.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return true;
    } catch {
      return false;
    }
  }

  async createPresignedUploadUrl(params: {
    key: string;
    contentType: string;
    contentLength: number;
    expiresInSeconds?: number;
  }): Promise<string> {
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ContentType: params.contentType,
      ContentLength: params.contentLength,
    });
    const url = await getSignedUrl(this.signingClient, cmd, {
      expiresIn: params.expiresInSeconds ?? 300,
    });
    return this.rewritePublicProxyUrl(url);
  }

  async createPresignedDownloadUrl(params: {
    key: string;
    originalFilename: string;
    versionId?: string | null;
    expiresInSeconds?: number;
  }): Promise<string> {
    const safeFilename = params.originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const cmd = new GetObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ...(params.versionId ? { VersionId: params.versionId } : {}),
      ResponseContentDisposition: `attachment; filename="${safeFilename}"`,
    });
    const url = await getSignedUrl(this.signingClient, cmd, {
      expiresIn: params.expiresInSeconds ?? 90,
    });
    return this.rewritePublicProxyUrl(url);
  }

  async headObject(key: string): Promise<S3HeadMetadata | null> {
    try {
      const res = await this.internalClient.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        contentLength: Number(res.ContentLength ?? 0),
        contentType: res.ContentType,
        eTag: res.ETag,
        versionId: res.VersionId,
      };
    } catch {
      return null;
    }
  }

  async getObjectWithVersion(
    key: string,
    versionId?: string | null,
  ): Promise<{
    buffer: Buffer;
    contentLength: number;
    contentType?: string;
    versionId?: string;
  } | null> {
    try {
      const res = await this.internalClient.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          ...(versionId ? { VersionId: versionId } : {}),
        }),
      );
      if (!res.Body) return null;
      const bytes = await res.Body.transformToByteArray();
      return {
        buffer: Buffer.from(bytes),
        contentLength: Number(res.ContentLength ?? bytes.byteLength),
        contentType: res.ContentType,
        versionId: res.VersionId,
      };
    } catch {
      return null;
    }
  }

  async copyToCleanZone(
    sourceKey: string,
    destinationKey: string,
    sourceVersionId?: string | null,
  ): Promise<{ versionId?: string }> {
    const encodedPath = sourceKey
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const copySource = sourceVersionId
      ? `${this.bucket}/${encodedPath}?versionId=${encodeURIComponent(sourceVersionId)}`
      : `${this.bucket}/${encodedPath}`;

    const res = await this.internalClient.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        CopySource: copySource,
        Key: destinationKey,
      }),
    );
    return { versionId: res.VersionId };
  }
}
