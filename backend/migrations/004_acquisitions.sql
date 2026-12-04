-- Reference copy of the "004: startup acquisitions" statements applied
-- automatically at startup by backend/migrations.py (idempotent, additive).
CREATE TABLE IF NOT EXISTS player_acquisitions (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    startup_id VARCHAR(50) NOT NULL,
    level INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, startup_id)
);
ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS campaign_bonus DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS viral_bonus DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS frenzy_bonus DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS daily_bonus DOUBLE PRECISION NOT NULL DEFAULT 0;
