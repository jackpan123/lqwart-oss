import { AwsClient } from 'aws4fetch';

type Bytes = Uint8Array | Buffer;

/** Upload request. Providers with `acceptsBlobBody` receive Blobs untouched. */
export interface StorageUploadOptions {
  body: Bytes;
  key: string;
  contentType?: string;
  bucket?: string;
  disposition?: 'inline' | 'attachment';
}

/** Same as StorageUploadOptions, but the body may be a Blob (e.g. a form File). */
export interface StorageBlobUploadOptions extends Omit<StorageUploadOptions, 'body'> {
  body: Bytes | Blob;
}

/** Fetch `url` and store it under `key`. */
export interface StorageDownloadUploadOptions {
  url: string;
  key: string;
  bucket?: string;
  contentType?: string;
  disposition?: 'inline' | 'attachment';
}

export interface StorageUploadResult {
  success: boolean;
  provider: string;
  url?: string;
  location?: string;
  bucket?: string;
  uploadPath?: string;
  key?: string;
  filename?: string;
  error?: string;
}

export interface StorageProvider {
  readonly name: string;
  /** True when uploadFile accepts a Blob body directly (streamed by fetch). */
  readonly acceptsBlobBody?: boolean;
  uploadFile(options: StorageUploadOptions | StorageBlobUploadOptions): Promise<StorageUploadResult>;
  downloadAndUpload(options: StorageDownloadUploadOptions): Promise<StorageUploadResult>;
  exists?(options: { key: string; bucket?: string }): Promise<boolean>;
  getPublicUrl?(options: { key: string; bucket?: string }): string;
}

export interface S3CompatibleConfig {
  endpoint: string;
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** Prefix inside the bucket (default "uploads"). */
  uploadPath?: string;
  /** Public base URL serving the bucket, e.g. https://media.example.com */
  publicDomain?: string;
}

const trimSlashes = (s: string) => s.replace(/^\/+|\/+$/g, '');

/** Any S3-compatible object store, signed with SigV4 via aws4fetch. */
class S3CompatibleProvider implements StorageProvider {
  readonly acceptsBlobBody = true;
  private readonly client: AwsClient;

  constructor(
    readonly name: string,
    protected readonly config: S3CompatibleConfig
  ) {
    this.client = new AwsClient({
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      region: config.region || 'auto',
    });
  }

  private get prefix(): string {
    return trimSlashes(this.config.uploadPath || 'uploads');
  }

  private objectUrl(key: string, bucket?: string): string {
    const base = this.config.endpoint.replace(/\/+$/, '');
    return `${base}/${bucket || this.config.bucket}/${this.prefix}/${key}`;
  }

  getPublicUrl({ key, bucket }: { key: string; bucket?: string }): string {
    const domain = this.config.publicDomain?.replace(/\/+$/, '');
    return domain ? `${domain}/${this.prefix}/${key}` : this.objectUrl(key, bucket);
  }

  async exists({ key, bucket }: { key: string; bucket?: string }): Promise<boolean> {
    if (!(bucket || this.config.bucket)) return false;
    try {
      const res = await this.client.fetch(this.objectUrl(key, bucket), { method: 'HEAD' });
      return res.ok;
    } catch {
      return false;
    }
  }

  async uploadFile(options: StorageUploadOptions | StorageBlobUploadOptions): Promise<StorageUploadResult> {
    const bucket = options.bucket || this.config.bucket;
    if (!bucket) return { success: false, error: 'Bucket is required', provider: this.name };
    try {
      const body = options.body instanceof Blob ? options.body : new Uint8Array(options.body);
      const size = body instanceof Blob ? body.size : body.byteLength;
      const location = this.objectUrl(options.key, bucket);
      const res = await this.client.fetch(location, {
        method: 'PUT',
        body: body as BodyInit,
        headers: {
          'Content-Type': options.contentType || 'application/octet-stream',
          'Content-Disposition': options.disposition || 'inline',
          'Content-Length': String(size),
          // Unsigned payload: aws4fetch would otherwise buffer the whole body to hash it.
          'X-Amz-Content-Sha256': 'UNSIGNED-PAYLOAD',
        },
      });
      if (!res.ok) return { success: false, error: `Upload failed: ${res.status} ${res.statusText}`, provider: this.name };
      return {
        success: true,
        provider: this.name,
        url: this.getPublicUrl({ key: options.key, bucket }),
        location,
        bucket,
        uploadPath: this.prefix,
        key: options.key,
        filename: options.key.split('/').pop(),
      };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : String(e), provider: this.name };
    }
  }

  async downloadAndUpload(options: StorageDownloadUploadOptions): Promise<StorageUploadResult> {
    try {
      const res = await fetch(options.url);
      if (!res.ok) return { success: false, error: `Download failed: HTTP ${res.status}`, provider: this.name };
      const body = new Uint8Array(await res.arrayBuffer());
      return this.uploadFile({ ...options, body });
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : String(e), provider: this.name };
    }
  }
}

/** Cloudflare R2. The endpoint defaults to https://<accountId>.r2.cloudflarestorage.com */
export class R2Provider extends S3CompatibleProvider {
  constructor({ accountId, endpoint, ...rest }: Omit<S3CompatibleConfig, 'endpoint'> & { accountId: string; endpoint?: string }) {
    super('r2', { ...rest, endpoint: endpoint || `https://${accountId}.r2.cloudflarestorage.com` });
  }
}

/** Amazon S3 or another S3-compatible service (MinIO, Backblaze B2, ...). */
export class S3Provider extends S3CompatibleProvider {
  constructor(config: S3CompatibleConfig) {
    super('s3', config);
  }
}

/** Routes calls to the default provider (the first one added, unless marked). */
export class StorageManager {
  private readonly providers: StorageProvider[] = [];
  private preferred?: StorageProvider;

  addProvider(provider: StorageProvider, isDefault = false): void {
    this.providers.push(provider);
    if (isDefault) this.preferred = provider;
  }

  getProvider(name: string): StorageProvider | undefined {
    return this.providers.find((p) => p.name === name);
  }

  private current(): StorageProvider {
    const provider = this.preferred ?? this.providers[0];
    if (!provider) throw new Error('No storage provider configured');
    return provider;
  }

  async uploadFile(options: StorageBlobUploadOptions): Promise<StorageUploadResult> {
    const provider = this.current();
    if (options.body instanceof Blob && !provider.acceptsBlobBody) {
      return provider.uploadFile({ ...options, body: new Uint8Array(await options.body.arrayBuffer()) });
    }
    return provider.uploadFile(options);
  }

  downloadAndUpload(options: StorageDownloadUploadOptions): Promise<StorageUploadResult> {
    return this.current().downloadAndUpload(options);
  }

  async exists(options: { key: string; bucket?: string }): Promise<boolean> {
    const provider = this.current();
    return provider.exists ? provider.exists(options) : false;
  }

  getPublicUrl(options: { key: string; bucket?: string }): string | undefined {
    return this.current().getPublicUrl?.(options);
  }
}
