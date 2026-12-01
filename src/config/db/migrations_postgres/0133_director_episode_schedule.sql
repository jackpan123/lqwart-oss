ALTER TABLE director_production_step DROP CONSTRAINT director_production_step_stage_check;
--> statement-breakpoint
ALTER TABLE director_production_step ADD CONSTRAINT director_production_step_stage_check CHECK(stage IN ('frame','frame_review','video','video_review','dialogue','dialogue_review', 'schedule','dialogue_placement','lipsync','lipsync_review','composition','preview','quality_review','final_export'));
