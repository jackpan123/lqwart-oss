import { R2Provider, S3Provider, StorageManager } from '@/extensions/storage';
import { getAllConfigs, type Configs } from '@/shared/models/config';

/**
 * Storage for the current settings. R2 is used when its keys and bucket are
 * set (and becomes the default); an S3-compatible store can be added as well.
 */
export async function getStorageService(configs?: Configs): Promise<StorageManager> {
  const s = configs ?? (await getAllConfigs());
  const manager = new StorageManager();
  if (s.r2_access_key && s.r2_secret_key && s.r2_bucket_name) {
    manager.addProvider(
      new R2Provider({
        accountId: s.r2_account_id || '',
        endpoint: s.r2_endpoint,
        accessKeyId: s.r2_access_key,
        secretAccessKey: s.r2_secret_key,
        bucket: s.r2_bucket_name,
        uploadPath: s.r2_upload_path,
        publicDomain: s.r2_domain,
      }),
      true
    );
  }
  if (s.s3_access_key && s.s3_secret_key && s.s3_bucket) {
    manager.addProvider(
      new S3Provider({
        endpoint: s.s3_endpoint,
        region: s.s3_region,
        accessKeyId: s.s3_access_key,
        secretAccessKey: s.s3_secret_key,
        bucket: s.s3_bucket,
        publicDomain: s.s3_domain,
      })
    );
  }
  return manager;
}
