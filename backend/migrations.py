"""Idempotent, additive schema migrations run at startup.

Every statement can be run any number of times and never deletes data:
columns are added with IF NOT EXISTS, constraints are only relaxed or
re-created with the same meaning plus ON DELETE CASCADE.
The same SQL is kept in migrations/001_crazygames_launch.sql for reference.
"""
import logging

from sqlalchemy import text

logger = logging.getLogger(__name__)

STATEMENTS = [
    # --- users: platform accounts (CrazyGames, guests) -------------------
    "ALTER TABLE users ALTER COLUMN email DROP NOT NULL",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS platform VARCHAR(20) DEFAULT 'web'",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS crazygames_user_id VARCHAR(128)",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS guest_token_hash VARCHAR(64)",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url VARCHAR(500)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_crazygames_user_id ON users (crazygames_user_id) WHERE crazygames_user_id IS NOT NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_guest_token_hash ON users (guest_token_hash) WHERE guest_token_hash IS NOT NULL",
    # --- player_stats: anti-cheat click bucket, prestige, ads ------------
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS total_clicks BIGINT NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS click_tokens DOUBLE PRECISION NOT NULL DEFAULT 30",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_click_at TIMESTAMPTZ",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS prestige_points INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS total_prestiges INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_daily_reward DOUBLE PRECISION NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS daily_doubled BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_ad_boost_at TIMESTAMPTZ",
    # --- achievements ----------------------------------------------------
    """CREATE TABLE IF NOT EXISTS player_achievements (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        achievement_id VARCHAR(50) NOT NULL,
        unlocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, achievement_id)
    )""",
    # --- base tables: cascade on account deletion (fixes delete bug) -----
    """DO $$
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
    END $$""",
    # --- leaderboard ------------------------------------------------------
    "CREATE INDEX IF NOT EXISTS idx_users_is_guest ON users (is_guest)",
    # --- 002: economy v2 (float effects, cached multipliers, viral, offline)
    "ALTER TABLE upgrades ALTER COLUMN effect TYPE DOUBLE PRECISION",
    # some databases have a CHECK limiting upgrade types to click/passive: allow synergy
    "ALTER TABLE upgrades DROP CONSTRAINT IF EXISTS upgrades_type_check",
    "ALTER TABLE player_stats ALTER COLUMN click_power TYPE DOUBLE PRECISION",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS synergy_pct DOUBLE PRECISION NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS click_multiplier DOUBLE PRECISION",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS passive_multiplier DOUBLE PRECISION",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS offline_cap_hours DOUBLE PRECISION",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS frenzy_until TIMESTAMPTZ",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS frenzy_mult DOUBLE PRECISION NOT NULL DEFAULT 1",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_viral_at TIMESTAMPTZ",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS total_virals INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_offline_gain DOUBLE PRECISION NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS last_offline_at TIMESTAMPTZ",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS offline_doubled BOOLEAN NOT NULL DEFAULT FALSE",
    # --- 003: marketing campaigns (replace the 3D base) --------------------
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS brand_xp DOUBLE PRECISION NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS total_campaigns INTEGER NOT NULL DEFAULT 0",
    """CREATE TABLE IF NOT EXISTS player_campaigns (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        slot INTEGER NOT NULL,
        campaign_id VARCHAR(50) NOT NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ends_at TIMESTAMPTZ NOT NULL,
        cost DOUBLE PRECISION NOT NULL,
        reward DOUBLE PRECISION NOT NULL,
        xp INTEGER NOT NULL,
        PRIMARY KEY (user_id, slot)
    )""",
    # Players who built a base get it converted once into brand XP, weighted
    # by what each building gave (generator/helicopter +5 %, tower +2 %/+2 %,
    # storage +2 h offline), so they keep roughly the same bonuses.
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS base_converted BOOLEAN NOT NULL DEFAULT FALSE",
    """UPDATE player_stats ps
       SET brand_xp = ps.brand_xp + b.xp, click_multiplier = NULL, base_converted = TRUE
       FROM (SELECT user_id, SUM(CASE building_type
                                   WHEN 'generator' THEN 25 WHEN 'helicopter' THEN 25
                                   WHEN 'storage' THEN 25 WHEN 'defense_tower' THEN 15
                                   ELSE 3 END) AS xp
             FROM base_buildings WHERE building_type <> 'core' GROUP BY user_id) b
       WHERE b.user_id = ps.user_id AND NOT ps.base_converted""",
    # --- 004: startup acquisitions -----------------------------------------
    """CREATE TABLE IF NOT EXISTS player_acquisitions (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        startup_id VARCHAR(50) NOT NULL,
        level INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, startup_id)
    )""",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS campaign_bonus DOUBLE PRECISION NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS viral_bonus DOUBLE PRECISION NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS frenzy_bonus DOUBLE PRECISION NOT NULL DEFAULT 0",
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS daily_bonus DOUBLE PRECISION NOT NULL DEFAULT 0",
    # --- 005: world expansion ----------------------------------------------
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS regions_open INTEGER NOT NULL DEFAULT 0",
    # --- 006: funding rounds ------------------------------------------------
    "ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS funding_round INTEGER NOT NULL DEFAULT 0",
    # --- 007: CrazyGames and guest players have no Supabase auth account.
    # A users.id -> auth.users(id) foreign key (added by hand in some Supabase
    # projects) would refuse them: drop any such key. Account deletion is
    # handled by the API, which removes the rows itself.
    """DO $$
    DECLARE c RECORD;
    BEGIN
      FOR c IN
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_namespace rn ON rn.oid = rel.relnamespace
        JOIN pg_class ref ON ref.oid = con.confrelid
        JOIN pg_namespace fn ON fn.oid = ref.relnamespace
        WHERE con.contype = 'f' AND rn.nspname = 'public' AND rel.relname = 'users'
          AND fn.nspname = 'auth' AND ref.relname = 'users'
      LOOP
        EXECUTE format('ALTER TABLE public.users DROP CONSTRAINT %I', c.conname);
      END LOOP;
    END $$""",
]
# Existing players are moved to the new economy lazily: their cached
# multipliers are NULL after this migration, which makes the next request
# recompute click power / income from their (kept) upgrade levels.


async def run_migrations(engine) -> None:
    async with engine.begin() as conn:
        for stmt in STATEMENTS:
            await conn.execute(text(stmt))
    logger.info("Schema migrations applied (%d statements)", len(STATEMENTS))


def as_sql_file() -> str:
    return "-- Generated from backend/migrations.py — safe to run several times.\n\n" + ";\n\n".join(
        s.strip() for s in STATEMENTS
    ) + ";\n"
