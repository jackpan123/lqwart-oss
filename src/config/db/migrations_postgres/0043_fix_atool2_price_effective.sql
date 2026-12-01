UPDATE model_price SET effective_at = to_timestamp(1787011200)
WHERE id LIKE 'pa-atool2-%' AND effective_at > to_timestamp(1787011200);
