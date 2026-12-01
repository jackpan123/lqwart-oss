ALTER TABLE creative_entity ADD COLUMN IF NOT EXISTS library_saved boolean NOT NULL DEFAULT false;
--> statement-breakpoint
UPDATE creative_entity SET library_saved = true WHERE origin_story_id IS NULL;
--> statement-breakpoint
ALTER TABLE creative_entity ADD COLUMN IF NOT EXISTS voice_asset_id text REFERENCES user_voice(id) ON DELETE RESTRICT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_creative_entity_voice_asset ON creative_entity(voice_asset_id) WHERE voice_asset_id IS NOT NULL;
--> statement-breakpoint

UPDATE creative_entity AS entity SET voice_asset_id = voice.id
FROM user_voice AS voice
WHERE voice.owner_id = entity.user_id AND voice.status = 'saved'
  AND voice.provider_voice_id = entity.voice_id AND entity.voice_asset_id IS NULL
  AND (SELECT count(*) FROM user_voice AS other WHERE other.owner_id = entity.user_id
       AND other.provider_voice_id = entity.voice_id AND other.status = 'saved') = 1;
