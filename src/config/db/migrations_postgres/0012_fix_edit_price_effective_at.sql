UPDATE model_price
SET effective_at = to_timestamp(1786060800000 / 1000.0)
WHERE canonical_model_id IN (
  'qwen-image-edit-2511',
  'nano-banana-pro-edit',
  'nano-banana-2-edit',
  'nano-banana-edit',
  'wan-2.7-image-pro-edit'
)
AND effective_at > to_timestamp(1786060800000 / 1000.0);
