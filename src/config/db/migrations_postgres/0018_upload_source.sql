ALTER TABLE "media_asset_meta" DROP CONSTRAINT "ck_media_asset_meta_source";--> statement-breakpoint
ALTER TABLE "media_asset_meta" ADD CONSTRAINT "ck_media_asset_meta_source"
  CHECK ("source" IN ('kernel', 'library-mirror', 'upload'));
