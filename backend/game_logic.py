"""Core, server-authoritative game rules shared by every router.

All mutating endpoints follow the same pattern:

    stats, offline_gain = await lock_stats(db, user.id)   # SELECT ... FOR UPDATE
    ... change stats ...
    await db.commit()                                      # releases the lock

Locking the player_stats row makes parallel requests run one after the other,
which closes the "send 10 purchases at once" double-spend exploits.
"""
import math
import uuid
from datetime import datetime, timezone

from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from models import (
    BaseBuilding,
    PlayerAchievement,
    PlayerStats,
    PlayerUpgrade,
    Upgrade,
)

MAX_OFFLINE_SECONDS = 24 * 60 * 60

# Click token bucket: a human tops out around 12-15 clicks/s.
CLICK_BUCKET_CAPACITY = 40.0
CLICK_REFILL_PER_SECOND = 20.0
MAX_CLICKS_PER_REQUEST = 200

# Prestige (see PHASE3_ROADMAP.md)
PRESTIGE_MIN_TOTAL = 1_000_000
PRESTIGE_BONUS_PER_POINT = 0.10


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: datetime | None) -> datetime | None:
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


# ---------------------------------------------------------------- prestige
def prestige_multiplier(stats: PlayerStats) -> float:
    return 1.0 + (stats.prestige_points or 0) * PRESTIGE_BONUS_PER_POINT


def prestige_points_for_total(total: float) -> int:
    if total < PRESTIGE_MIN_TOTAL:
        return 0
    return int(math.floor(math.sqrt(total / PRESTIGE_MIN_TOTAL)))


def prestige_gain(stats: PlayerStats) -> int:
    return max(
        0,
        prestige_points_for_total(stats.total_users_generated or 0)
        - (stats.prestige_points or 0),
    )


def effective_click_power(stats: PlayerStats) -> float:
    return (stats.click_power or 1) * prestige_multiplier(stats)


def effective_passive_income(stats: PlayerStats) -> float:
    return (stats.passive_income or 0) * prestige_multiplier(stats)


# ------------------------------------------------------------ stats rows
async def ensure_player_stats(db: AsyncSession, user_id) -> None:
    """Create the stats row and one row per upgrade if missing.

    Uses INSERT ... ON CONFLICT DO NOTHING so two first requests arriving at
    the same time cannot crash on the unique constraint."""
    await db.execute(
        pg_insert(PlayerStats.__table__)
        .values(user_id=user_id)
        .on_conflict_do_nothing(index_elements=["user_id"])
    )
    upgrade_ids = (await db.execute(select(Upgrade.id))).scalars().all()
    if upgrade_ids:
        await db.execute(
            pg_insert(PlayerUpgrade.__table__)
            .values(
                [
                    {"id": uuid.uuid4(), "user_id": user_id, "upgrade_id": uid, "level": 0}
                    for uid in upgrade_ids
                ]
            )
            .on_conflict_do_nothing(index_elements=["user_id", "upgrade_id"])
        )


def apply_passive_income(stats: PlayerStats, now: datetime | None = None) -> float:
    """Credit passive income since last calculation (capped at 24h). No commit."""
    now = now or utc_now()
    last = _aware(stats.last_calculated_at) or now
    elapsed = max(0.0, min((now - last).total_seconds(), MAX_OFFLINE_SECONDS))
    gained = 0.0
    income = effective_passive_income(stats)
    if elapsed > 0 and income > 0:
        gained = income * elapsed
        stats.current_users = (stats.current_users or 0) + gained
        stats.total_users_generated = (stats.total_users_generated or 0) + gained
    stats.last_calculated_at = now
    return gained


async def lock_stats(db: AsyncSession, user_id) -> tuple[PlayerStats, float]:
    """Return the player's stats row locked FOR UPDATE, passive income applied."""
    await ensure_player_stats(db, user_id)
    stats = (
        await db.execute(
            select(PlayerStats)
            .where(PlayerStats.user_id == user_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    gained = apply_passive_income(stats)
    return stats, gained


# ------------------------------------------------------------ clicks
def consume_clicks(stats: PlayerStats, requested: int, now: datetime | None = None) -> int:
    """Token bucket: returns how many of the requested clicks are accepted."""
    now = now or utc_now()
    requested = max(0, min(int(requested), MAX_CLICKS_PER_REQUEST))
    last = _aware(stats.last_click_at)
    tokens = stats.click_tokens if stats.click_tokens is not None else CLICK_BUCKET_CAPACITY
    if last is not None:
        tokens += max(0.0, (now - last).total_seconds()) * CLICK_REFILL_PER_SECOND
    tokens = min(tokens, CLICK_BUCKET_CAPACITY + MAX_CLICKS_PER_REQUEST)
    accepted = int(min(requested, math.floor(tokens)))
    stats.click_tokens = min(CLICK_BUCKET_CAPACITY, tokens - accepted)
    stats.last_click_at = now
    return accepted


# ------------------------------------------------------------ upgrades
async def recalculate_player_stats(db: AsyncSession, stats: PlayerStats) -> None:
    """Recompute base click power / passive income / level from upgrades. No commit."""
    await db.flush()
    rows = (
        await db.execute(
            select(PlayerUpgrade)
            .options(selectinload(PlayerUpgrade.upgrade))
            .where(PlayerUpgrade.user_id == stats.user_id)
        )
    ).scalars().all()
    click_power, passive_income, total_levels = 1, 0, 0
    for pu in rows:
        if pu.level > 0:
            total_levels += pu.level
            if pu.upgrade.type == "click":
                click_power += pu.upgrade.effect * pu.level
            else:
                passive_income += pu.upgrade.effect * pu.level
    stats.click_power = click_power
    stats.passive_income = passive_income
    stats.level = 1 + (total_levels // 5)


# ------------------------------------------------------------ achievements
# (id, category, metric, target, reward_users)
ACHIEVEMENTS = [
    ("first_click", "clicks", "total_clicks", 1, 10),
    ("clicker", "clicks", "total_clicks", 100, 100),
    ("click_master", "clicks", "total_clicks", 10_000, 5_000),
    ("click_legend", "clicks", "total_clicks", 1_000_000, 1_000_000),
    ("startup_founded", "users", "total_users_generated", 100, 50),
    ("growing_business", "users", "total_users_generated", 10_000, 2_500),
    ("unicorn", "users", "total_users_generated", 1_000_000, 100_000),
    ("decacorn", "users", "total_users_generated", 10_000_000_000, 500_000_000),
    ("first_upgrade", "upgrades", "upgrade_levels", 1, 25),
    ("diversified", "upgrades", "upgrade_types_owned", 10, 50_000),
    ("maxed_out", "upgrades", "max_upgrade_level", 100, 10_000_000),
    ("automated", "income", "passive_income", 10, 500),
    ("money_machine", "income", "passive_income", 1_000, 1_000_000),
    ("fresh_start", "prestige", "total_prestiges", 1, 0),
    ("veteran", "prestige", "total_prestiges", 10, 0),
    ("immortal", "prestige", "total_prestiges", 100, 0),
    ("loyal_week", "daily", "daily_streak", 7, 5_000),
    ("regular", "daily", "total_daily_claims", 30, 50_000),
    ("architect", "base", "buildings", 10, 250_000),
]
ACHIEVEMENT_IDS = {a[0] for a in ACHIEVEMENTS}


async def achievement_metrics(db: AsyncSession, stats: PlayerStats) -> dict:
    up = (
        await db.execute(
            select(
                func.coalesce(func.sum(PlayerUpgrade.level), 0),
                func.coalesce(func.max(PlayerUpgrade.level), 0),
                func.count().filter(PlayerUpgrade.level > 0),
            ).where(PlayerUpgrade.user_id == stats.user_id)
        )
    ).one()
    buildings = (
        await db.execute(
            select(func.count())
            .select_from(BaseBuilding)
            .where(
                BaseBuilding.user_id == stats.user_id,
                BaseBuilding.building_type != "core",
            )
        )
    ).scalar() or 0
    return {
        "total_clicks": stats.total_clicks or 0,
        "total_users_generated": stats.total_users_generated or 0,
        "upgrade_levels": int(up[0]),
        "max_upgrade_level": int(up[1]),
        "upgrade_types_owned": int(up[2]),
        "passive_income": effective_passive_income(stats),
        "total_prestiges": stats.total_prestiges or 0,
        "daily_streak": stats.daily_streak or 0,
        "total_daily_claims": stats.total_daily_claims or 0,
        "buildings": int(buildings),
    }


async def check_achievements(db: AsyncSession, stats: PlayerStats) -> list[dict]:
    """Unlock newly reached achievements, credit their reward. No commit.

    Must be called while the stats row is locked."""
    owned = set(
        (
            await db.execute(
                select(PlayerAchievement.achievement_id).where(
                    PlayerAchievement.user_id == stats.user_id
                )
            )
        ).scalars().all()
    )
    pending = [a for a in ACHIEVEMENTS if a[0] not in owned]
    if not pending:
        return []
    metrics = await achievement_metrics(db, stats)
    unlocked = []
    for ach_id, category, metric, target, reward in pending:
        if metrics[metric] >= target:
            result = await db.execute(
                pg_insert(PlayerAchievement.__table__)
                .values(user_id=stats.user_id, achievement_id=ach_id)
                .on_conflict_do_nothing()
            )
            if result.rowcount:
                stats.current_users = (stats.current_users or 0) + reward
                unlocked.append({"id": ach_id, "category": category, "reward": reward})
    return unlocked


async def list_achievements(db: AsyncSession, stats: PlayerStats) -> list[dict]:
    rows = (
        await db.execute(
            select(PlayerAchievement).where(PlayerAchievement.user_id == stats.user_id)
        )
    ).scalars().all()
    owned = {r.achievement_id: r.unlocked_at for r in rows}
    metrics = await achievement_metrics(db, stats)
    return [
        {
            "id": ach_id,
            "category": category,
            "target": target,
            "progress": min(metrics[metric], target),
            "reward": reward,
            "unlocked": ach_id in owned,
            "unlocked_at": owned[ach_id].isoformat() if ach_id in owned else None,
        }
        for ach_id, category, metric, target, reward in ACHIEVEMENTS
    ]


async def reset_upgrades(db: AsyncSession, user_id) -> None:
    await db.execute(
        update(PlayerUpgrade).where(PlayerUpgrade.user_id == user_id).values(level=0)
    )
