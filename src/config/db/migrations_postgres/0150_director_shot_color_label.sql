ALTER TABLE director_shot ADD COLUMN IF NOT EXISTS color_label text;
--> statement-breakpoint
ALTER TABLE director_shot ADD CONSTRAINT director_shot_color_label_check
CHECK (color_label IS NULL OR color_label IN ('pink','yellow','red','blue','green','purple'));
