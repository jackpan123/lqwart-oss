ALTER TABLE model_price ADD COLUMN IF NOT EXISTS variant text;
--> statement-breakpoint
COMMENT ON COLUMN model_price.variant IS 'Endpoint tier this price applies to (e.g. resolution literal 1080p / 4k / 2K). NULL = applies to every request for the model.';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_model_price_variant ON model_price (canonical_model_id, variant, effective_at DESC);
