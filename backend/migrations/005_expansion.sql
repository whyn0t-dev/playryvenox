-- Reference copy of "005: world expansion", applied at startup by backend/migrations.py.
ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS regions_open INTEGER NOT NULL DEFAULT 0;
