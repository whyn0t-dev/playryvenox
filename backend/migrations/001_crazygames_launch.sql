-- Generated from backend/migrations.py — safe to run several times.

ALTER TABLE users ALTER COLUMN email DROP NOT NULL;

ALTER TABLE users ADD COLUMN IF NOT EXISTS platform VARCHAR(20) DEFAULT 'web';

ALTER TABLE users ADD COLUMN IF NOT EXISTS crazygames_user_id VARCHAR(128);

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE users ADD COLUMN IF NOT EXISTS guest_token_hash VARCHAR(64);

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url VARCHAR(500);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_crazygames_user_id ON users (crazygames_user_id) WHERE crazygames_user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_guest_token_hash ON users (guest_token_hash) WHERE guest_token_hash IS NOT NULL;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS total_clicks BIGINT NOT NULL DEFAULT 0;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS click_tokens DOUBLE PRECISION NOT NULL DEFAULT 30;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_click_at TIMESTAMPTZ;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS prestige_points INTEGER NOT NULL DEFAULT 0;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS total_prestiges INTEGER NOT NULL DEFAULT 0;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_daily_reward DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS daily_doubled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_ad_boost_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS player_achievements (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        achievement_id VARCHAR(50) NOT NULL,
        unlocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, achievement_id)
    );

DO $$
    DECLARE c RECORD;
    BEGIN
      FOR c IN
        SELECT con.conname, rel.relname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_class ref ON ref.oid = con.confrelid
        WHERE con.contype = 'f' AND ref.relname = 'users'
          AND rel.relname IN ('base_buildings', 'base_stats')
          AND con.confdeltype <> 'c'
      LOOP
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', c.relname, c.conname);
        EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE', c.relname, c.conname);
      END LOOP;
    END $$;

CREATE INDEX IF NOT EXISTS idx_users_is_guest ON users (is_guest);

ALTER TABLE upgrades ALTER COLUMN effect TYPE DOUBLE PRECISION;

ALTER TABLE player_stats ALTER COLUMN click_power TYPE DOUBLE PRECISION;

ALTER TABLE upgrades DROP CONSTRAINT IF EXISTS upgrades_type_check;
ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS synergy_pct DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS click_multiplier DOUBLE PRECISION;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS passive_multiplier DOUBLE PRECISION;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS offline_cap_hours DOUBLE PRECISION;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS frenzy_until TIMESTAMPTZ;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS frenzy_mult DOUBLE PRECISION NOT NULL DEFAULT 1;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_viral_at TIMESTAMPTZ;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS total_virals INTEGER NOT NULL DEFAULT 0;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_offline_gain DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_offline_at TIMESTAMPTZ;

ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS offline_doubled BOOLEAN NOT NULL DEFAULT FALSE;
