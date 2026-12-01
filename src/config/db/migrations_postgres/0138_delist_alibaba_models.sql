UPDATE canonical_model
SET status = 'deprecated', updated_at = now()
WHERE id IN (

  'wan-2.2', 'wan-2.5', 'wan-2.6', 'wan-2.7', 'wan-3.0', 'wan-3.0-prime',
  'wan-2.7-edit', 'wan-ref2v',

  'wan-vace', 'wan-animate-replace', 'wan-motion',

  'wan-2.7-image', 'wan-2.7-image-pro', 'wan-2.7-image-pro-edit',

  'qwen-image', 'qwen-image-2', 'qwen-image-3', 'qwen-image-max',
  'qwen-image-edit-2511',

  'happyhorse', 'happyhorse-1.1', 'happyhorse-edit',

  'z-image-turbo'
);
--> statement-breakpoint

UPDATE model_provider_route
SET enabled = false, updated_at = now()
WHERE canonical_model_id IN (
  'wan-2.2', 'wan-2.5', 'wan-2.6', 'wan-2.7', 'wan-3.0', 'wan-3.0-prime',
  'wan-2.7-edit', 'wan-ref2v',
  'wan-vace', 'wan-animate-replace', 'wan-motion',
  'wan-2.7-image', 'wan-2.7-image-pro', 'wan-2.7-image-pro-edit',
  'qwen-image', 'qwen-image-2', 'qwen-image-3', 'qwen-image-max',
  'qwen-image-edit-2511',
  'happyhorse', 'happyhorse-1.1', 'happyhorse-edit',
  'z-image-turbo'
);
