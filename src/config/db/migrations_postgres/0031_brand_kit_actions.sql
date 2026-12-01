ALTER TABLE "brand_kit_item" DROP CONSTRAINT IF EXISTS "ck_brand_kit_item_slot";
--> statement-breakpoint
ALTER TABLE "brand_kit_item" ADD CONSTRAINT "ck_brand_kit_item_slot"
  CHECK ("slot" IN ('logo', 'color', 'font', 'image', 'style', 'rule'));
--> statement-breakpoint
ALTER TABLE "brand_kit" ADD COLUMN IF NOT EXISTS "description" text;
--> statement-breakpoint
ALTER TABLE "brand_kit" ADD COLUMN IF NOT EXISTS "cover_url" text;
