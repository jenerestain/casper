-- Which preset (1..=8) the current picture is, so the settings page can highlight it after a reload. 0 = an upload or none.
ALTER TABLE profiles ADD COLUMN avatar_preset smallint NOT NULL DEFAULT 0;
