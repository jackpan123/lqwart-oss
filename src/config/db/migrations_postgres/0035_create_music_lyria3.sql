UPDATE model_provider_route
   SET provider_model_id = 'fal-ai/lyria3'
 WHERE id = 'fal-atool:fal-ai/lyria2';
--> statement-breakpoint

UPDATE canonical_model
   SET display_name = 'Lyria 3'
 WHERE id = 'lyria2';
