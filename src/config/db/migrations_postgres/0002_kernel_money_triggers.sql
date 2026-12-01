CREATE FUNCTION trg_credit_reservation_funds_fn() RETURNS trigger AS $$
BEGIN
  IF (
    COALESCE((
      SELECT SUM(remaining_credits) FROM credit
      WHERE user_id = NEW.owner_id
        AND transaction_type = 'grant'
        AND status = 'active'
        AND remaining_credits > 0
        AND (expires_at IS NULL OR expires_at > (now() AT TIME ZONE 'UTC'))
    ), 0)
    -
    COALESCE((
      SELECT SUM(credits) FROM credit_reservation
      WHERE owner_id = NEW.owner_id AND state = 'HELD'
    ), 0)
  ) < NEW.credits THEN
    RAISE EXCEPTION 'INSUFFICIENT_CREDITS';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER trg_credit_reservation_funds
BEFORE INSERT ON credit_reservation
FOR EACH ROW
EXECUTE FUNCTION trg_credit_reservation_funds_fn();
--> statement-breakpoint

CREATE FUNCTION trg_credit_grant_overdraw_fn() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'GRANT_OVERDRAWN';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER trg_credit_grant_overdraw
BEFORE UPDATE OF remaining_credits ON credit
FOR EACH ROW
WHEN (NEW.remaining_credits < 0)
EXECUTE FUNCTION trg_credit_grant_overdraw_fn();
