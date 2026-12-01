ALTER TABLE "credit" ADD COLUMN IF NOT EXISTS "owner_type" text NOT NULL DEFAULT 'user';
--> statement-breakpoint
ALTER TABLE "credit" ADD COLUMN IF NOT EXISTS "owner_id" text;
--> statement-breakpoint
UPDATE "credit" SET "owner_id" = "user_id" WHERE "owner_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "credit" ALTER COLUMN "owner_id" SET NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_credit_owner_type') THEN
    ALTER TABLE "credit" ADD CONSTRAINT "ck_credit_owner_type" CHECK ("owner_type" IN ('user', 'organization'));
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION trg_credit_owner_default_fn() RETURNS trigger AS $$
BEGIN
  IF NEW.owner_type IS NULL THEN
    NEW.owner_type := 'user';
  END IF;
  IF NEW.owner_id IS NULL THEN
    NEW.owner_id := NEW.user_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_credit_owner_default ON "credit";
--> statement-breakpoint
CREATE TRIGGER trg_credit_owner_default
BEFORE INSERT ON "credit"
FOR EACH ROW
EXECUTE FUNCTION trg_credit_owner_default_fn();
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_credit_consume_fifo";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_credit_consume_fifo" ON "credit" ("owner_type", "owner_id", "status", "transaction_type", "remaining_credits", "expires_at");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION trg_credit_reservation_funds_fn() RETURNS trigger AS $$
BEGIN
  IF (
    COALESCE((
      SELECT SUM(remaining_credits) FROM credit
      WHERE owner_type = NEW.owner_type
        AND owner_id = NEW.owner_id
        AND transaction_type = 'grant'
        AND status = 'active'
        AND remaining_credits > 0
        AND (expires_at IS NULL OR expires_at > (now() AT TIME ZONE 'UTC'))
    ), 0)
    -
    COALESCE((
      SELECT SUM(credits) FROM credit_reservation
      WHERE owner_type = NEW.owner_type
        AND owner_id = NEW.owner_id
        AND state = 'HELD'
    ), 0)
  ) < NEW.credits THEN
    RAISE EXCEPTION 'INSUFFICIENT_CREDITS';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
