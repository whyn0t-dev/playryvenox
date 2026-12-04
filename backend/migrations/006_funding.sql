-- Reference copy of "006: funding rounds", applied at startup by backend/migrations.py.
ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS funding_round INTEGER NOT NULL DEFAULT 0;
