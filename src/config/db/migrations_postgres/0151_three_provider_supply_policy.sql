UPDATE model_provider_route SET enabled = false, updated_at = now()
WHERE enabled = true
  AND provider_slug NOT IN ('minimax','kling','byteplus','seedream','byteplus-speech','stub');
--> statement-breakpoint
UPDATE canonical_model m SET status = 'deprecated', updated_at = now()
WHERE m.status = 'live' AND NOT EXISTS (
  SELECT 1 FROM model_provider_route r WHERE r.canonical_model_id = m.id
    AND r.enabled = true
    AND r.provider_slug IN ('minimax','kling','byteplus','seedream','byteplus-speech','stub')
);
