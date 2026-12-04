-- Reference copy of the "003: marketing campaigns" statements applied
-- automatically at startup by backend/migrations.py (idempotent, additive).
ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS brand_xp DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS total_campaigns INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS player_campaigns (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slot INTEGER NOT NULL,
    campaign_id VARCHAR(50) NOT NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ends_at TIMESTAMPTZ NOT NULL,
    cost DOUBLE PRECISION NOT NULL,
    reward DOUBLE PRECISION NOT NULL,
    xp INTEGER NOT NULL,
    PRIMARY KEY (user_id, slot)
);
-- The old 3D base is converted once into brand XP, weighted by building type.
ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS base_converted BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE player_stats ps
   SET brand_xp = ps.brand_xp + b.xp, click_multiplier = NULL, base_converted = TRUE
  FROM (SELECT user_id, SUM(CASE building_type
                              WHEN 'generator' THEN 25 WHEN 'helicopter' THEN 25
                              WHEN 'storage' THEN 25 WHEN 'defense_tower' THEN 15
                              ELSE 3 END) AS xp
        FROM base_buildings WHERE building_type <> 'core' GROUP BY user_id) b
 WHERE b.user_id = ps.user_id AND NOT ps.base_converted;
