"""Core, server-authoritative game rules shared by every router.

All mutating endpoints follow the same pattern:

    stats, offline_gain = await lock_stats(db, user.id)   # SELECT ... FOR UPDATE
    ... change stats ...
    await db.commit()                                      # releases the lock

Locking the player_stats row makes parallel requests run one after the other,
which closes the "send 10 purchases at once" double-spend exploits.

Numbers are defined in economy.py. Derived values that depend on other tables
(prestige + brand level from campaigns) are cached on player_stats (click_multiplier,
passive_multiplier, offline_cap_hours, synergy_pct) and refreshed whenever
their inputs change, so a normal request touches a single row.
"""
import math
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from economy import (
    ACQUISITIONS_BY_ID,
    BASE_OFFLINE_HOURS,
    MAX_OFFLINE_HOURS,
    PRESTIGE_BONUS_PER_POINT,
    PRESTIGE_MIN_TOTAL,
    UPGRADES,
    UPGRADES_BY_ID,
    acquisition_bonuses,
    brand_bonuses,
    brand_level,
    expansion_bonus,
    funding_perks,
    FUNDING_ROUNDS,
    REGIONS,
    VIRAL_RUSH_INTERVAL,
    upgrade_output,
)
from models import PlayerAcquisition, PlayerAchievement, PlayerStats, PlayerUpgrade

# Click token bucket: a human tops out around 12-15 clicks/s. Clients send
# batches every ~2 s, so the bucket must absorb one batch.
CLICK_BUCKET_CAPACITY = 60.0
CLICK_REFILL_PER_SECOND = 20.0
MAX_CLICKS_PER_REQUEST = 200


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def aware(dt: datetime | None) -> datetime | None:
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
    return max(0, prestige_points_for_total(stats.total_users_generated or 0) - (stats.prestige_points or 0))


# ---------------------------------------------------------------- rates
def effective_passive_income(stats: PlayerStats) -> float:
    return (stats.passive_income or 0) * (stats.passive_multiplier or 1.0)


def effective_click_power(stats: PlayerStats) -> float:
    """Users per click, without temporary frenzy."""
    synergy = effective_passive_income(stats) * (stats.synergy_pct or 0) / 100.0
    return (stats.click_power or 1) * (stats.click_multiplier or 1.0) + synergy


def frenzy_active(stats: PlayerStats, now: datetime | None = None) -> bool:
    until = aware(stats.frenzy_until)
    return bool(until and until > (now or utc_now()))


def current_click_value(stats: PlayerStats, now: datetime | None = None) -> float:
    mult = (stats.frenzy_mult or 1.0) if frenzy_active(stats, now) else 1.0
    return effective_click_power(stats) * mult


def offline_cap_seconds(stats: PlayerStats) -> float:
    return float(stats.offline_cap_hours or BASE_OFFLINE_HOURS) * 3600


async def acquisition_levels(db: AsyncSession, user_id) -> dict[str, int]:
    rows = (
        await db.execute(
            select(PlayerAcquisition.startup_id, PlayerAcquisition.level).where(PlayerAcquisition.user_id == user_id)
        )
    ).all()
    return {sid: lvl or 0 for sid, lvl in rows}


async def refresh_multipliers(db: AsyncSession, stats: PlayerStats) -> None:
    """Recompute cached multipliers from prestige, brand level (campaigns),
    acquired startups, world expansion and funding rounds. No commit.
    Call it whenever one of those changes."""
    await db.flush()
    brand = brand_bonuses(brand_level(stats.brand_xp or 0))
    acq = acquisition_bonuses(await acquisition_levels(db, stats.user_id))
    world = expansion_bonus(stats.regions_open or 0)
    funding = funding_perks(stats.funding_round or 0)
    p = prestige_multiplier(stats)
    stats.click_multiplier = round(p * (1 + brand["click"] + acq["click"] + world + funding["bonus"]), 6)
    stats.passive_multiplier = round(p * (1 + brand["passive"] + acq["passive"] + world + funding["bonus"]), 6)
    stats.offline_cap_hours = min(
        MAX_OFFLINE_HOURS,
        BASE_OFFLINE_HOURS + brand["offline_hours"] + acq["offline_hours"] + funding["offline_hours"],
    )
    stats.campaign_bonus = acq["campaign"]
    stats.viral_bonus = acq["viral"]
    stats.frenzy_bonus = acq["frenzy_add"]
    stats.daily_bonus = acq["daily"]


# ------------------------------------------------------------ stats rows
async def ensure_player_stats(db: AsyncSession, user_id) -> None:
    """Create the stats row if missing (race-safe). Upgrade rows are created
    lazily on first purchase; a missing row simply means level 0."""
    await db.execute(
        pg_insert(PlayerStats.__table__)
        .values(user_id=user_id)
        .on_conflict_do_nothing(index_elements=["user_id"])
    )


def apply_passive_income(stats: PlayerStats, now: datetime | None = None) -> float:
    """Credit passive income since last calculation (capped by the player's
    offline cap). No commit."""
    now = now or utc_now()
    last = aware(stats.last_calculated_at) or now
    elapsed = max(0.0, min((now - last).total_seconds(), offline_cap_seconds(stats)))
    gained = 0.0
    income = effective_passive_income(stats)
    if elapsed > 0 and income > 0:
        gained = income * elapsed
        stats.current_users = (stats.current_users or 0) + gained
        stats.total_users_generated = (stats.total_users_generated or 0) + gained
    stats.last_calculated_at = now
    # Remember a real "welcome back" (more than 2 minutes away) for the x2 offer.
    if elapsed >= 120 and gained > 0:
        stats.last_offline_gain = gained
        stats.last_offline_at = now
        stats.offline_doubled = False
    return gained


async def lock_stats(db: AsyncSession, user_id) -> tuple[PlayerStats, float]:
    """Return the player's stats row locked FOR UPDATE, passive income applied.

    Hot path: one SELECT ... FOR UPDATE. The INSERT only runs for a brand-new player."""
    query = (
        select(PlayerStats)
        .where(PlayerStats.user_id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    stats = (await db.execute(query)).scalar_one_or_none()
    if stats is None:
        await ensure_player_stats(db, user_id)
        stats = (await db.execute(query)).scalar_one()
    if stats.click_multiplier is None or stats.passive_multiplier is None or stats.offline_cap_hours is None:
        # First request under the current economy (new player, or existing
        # player after the economy-v2 migration): rebuild everything from levels.
        await recalculate_player_stats(db, stats)
        await refresh_multipliers(db, stats)
    gained = apply_passive_income(stats)
    return stats, gained


# ------------------------------------------------------------ clicks
def consume_clicks(stats: PlayerStats, requested: int, now: datetime | None = None) -> int:
    """Token bucket: returns how many of the requested clicks are accepted."""
    now = now or utc_now()
    requested = max(0, min(int(requested), MAX_CLICKS_PER_REQUEST))
    last = aware(stats.last_click_at)
    tokens = stats.click_tokens if stats.click_tokens is not None else CLICK_BUCKET_CAPACITY
    if last is not None:
        tokens += max(0.0, (now - last).total_seconds()) * CLICK_REFILL_PER_SECOND
    tokens = min(tokens, CLICK_BUCKET_CAPACITY + MAX_CLICKS_PER_REQUEST)
    accepted = int(min(requested, math.floor(tokens)))
    stats.click_tokens = min(CLICK_BUCKET_CAPACITY, tokens - accepted)
    stats.last_click_at = now
    return accepted


# ------------------------------------------------------------ upgrades
async def upgrade_levels(db: AsyncSession, user_id) -> dict[str, int]:
    rows = (
        await db.execute(
            select(PlayerUpgrade.upgrade_id, PlayerUpgrade.level).where(PlayerUpgrade.user_id == user_id)
        )
    ).all()
    return {uid: lvl or 0 for uid, lvl in rows}


def rates_from_levels(levels: dict[str, int]) -> tuple[float, float, float, int]:
    click_power, passive_income, synergy_pct, total_levels = 1.0, 0.0, 0.0, 0
    for uid, level in levels.items():
        u = UPGRADES_BY_ID.get(uid)
        if not u or level <= 0:
            continue
        total_levels += level
        out = upgrade_output(u, level)
        if u["type"] == "click":
            click_power += out
        elif u["type"] == "passive":
            passive_income += out
        elif u["type"] == "synergy":
            synergy_pct += u["effect"] * level  # no milestone doubling on %
    return click_power, passive_income, synergy_pct, total_levels


async def recalculate_player_stats(db: AsyncSession, stats: PlayerStats) -> None:
    """Recompute base click power / passive income / synergy / level. No commit."""
    await db.flush()
    click, passive, synergy, total_levels = rates_from_levels(await upgrade_levels(db, stats.user_id))
    stats.click_power = click
    stats.passive_income = passive
    stats.synergy_pct = synergy
    stats.level = 1 + (total_levels // 5)


# ------------------------------------------------------------ achievements
# (id, category, metric, target, reward_users)
ACHIEVEMENTS = [
    ("first_click", "clicks", "total_clicks", 1, 10),
    ("clicker", "clicks", "total_clicks", 100, 100),
    ("click_master", "clicks", "total_clicks", 10_000, 50_000),
    ("click_legend", "clicks", "total_clicks", 1_000_000, 1e9),
    ("startup_founded", "users", "total_users_generated", 100, 50),
    ("growing_business", "users", "total_users_generated", 10_000, 2_500),
    ("unicorn", "users", "total_users_generated", 1_000_000, 100_000),
    ("decacorn", "users", "total_users_generated", 10_000_000_000, 1e9),
    ("empire", "users", "total_users_generated", 1e12, 5e10),
    ("galactic", "users", "total_users_generated", 1e15, 5e13),
    ("first_upgrade", "upgrades", "upgrade_levels", 1, 25),
    ("diversified", "upgrades", "upgrade_types_owned", len(UPGRADES), 5e7),
    ("first_milestone", "upgrades", "max_upgrade_level", 25, 25_000),
    ("maxed_out", "upgrades", "max_upgrade_level", 100, 1e9),
    ("automated", "income", "passive_income", 10, 500),
    ("money_machine", "income", "passive_income", 10_000, 5_000_000),
    ("printing_press", "income", "passive_income", 10_000_000, 5e9),
    ("fresh_start", "prestige", "total_prestiges", 1, 0),
    ("veteran", "prestige", "total_prestiges", 10, 0),
    ("immortal", "prestige", "total_prestiges", 100, 0),
    ("loyal_week", "daily", "daily_streak", 7, 5_000),
    ("regular", "daily", "total_daily_claims", 30, 50_000),
    ("viral_hit", "events", "total_virals", 1, 1_000),
    ("trendsetter", "events", "total_virals", 50, 1_000_000),
    ("first_campaign", "campaigns", "total_campaigns", 1, 100),
    ("ad_agency", "campaigns", "total_campaigns", 100, 1_000_000),
    ("household_name", "campaigns", "brand_level", 10, 1e8),
    ("first_acquisition", "acquisitions", "acquisitions_owned", 1, 10_000),
    ("serial_acquirer", "acquisitions", "acquisitions_owned", 5, 5e7),
    ("full_integration", "acquisitions", "acquisitions_maxed", 1, 1e9),
    ("going_global", "expansion", "regions_open", 1, 1e6),
    ("world_domination", "expansion", "regions_open", len(REGIONS), 1e13),
    ("seed_funded", "funding", "funding_round", 1, 5_000),
    ("unicorn_ipo", "funding", "funding_round", len(FUNDING_ROUNDS), 1e11),
]
ACHIEVEMENT_IDS = {a[0] for a in ACHIEVEMENTS}
_CLICK_TARGETS = sorted(t for _, _, m, t, _ in ACHIEVEMENTS if m == "total_clicks")
_TOTAL_TARGETS = sorted(t for _, _, m, t, _ in ACHIEVEMENTS if m == "total_users_generated")


def crossed_click_or_total_target(before: tuple[float, float], after: tuple[float, float]) -> bool:
    """True if a click/total achievement threshold was crossed between two
    snapshots (clicks, total). Lets the hot click path skip the achievement
    queries entirely in the common case."""
    return any(before[0] < t <= after[0] for t in _CLICK_TARGETS) or any(
        before[1] < t <= after[1] for t in _TOTAL_TARGETS
    )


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
    acq = await acquisition_levels(db, stats.user_id)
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
        "total_virals": stats.total_virals or 0,
        "total_campaigns": stats.total_campaigns or 0,
        "brand_level": brand_level(stats.brand_xp or 0),
        "regions_open": stats.regions_open or 0,
        "funding_round": stats.funding_round or 0,
        "acquisitions_owned": sum(1 for lv in acq.values() if lv > 0),
        "acquisitions_maxed": sum(
            1 for sid, lv in acq.items() if sid in ACQUISITIONS_BY_ID and lv >= ACQUISITIONS_BY_ID[sid]["max_level"]
        ),
    }


async def check_achievements(db: AsyncSession, stats: PlayerStats) -> list[dict]:
    """Unlock newly reached achievements, credit their reward. No commit.

    Must be called while the stats row is locked."""
    owned = set(
        (
            await db.execute(
                select(PlayerAchievement.achievement_id).where(PlayerAchievement.user_id == stats.user_id)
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
        await db.execute(select(PlayerAchievement).where(PlayerAchievement.user_id == stats.user_id))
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
    await db.execute(update(PlayerUpgrade).where(PlayerUpgrade.user_id == user_id).values(level=0))


async def reset_acquisitions(db: AsyncSession, user_id) -> None:
    await db.execute(delete(PlayerAcquisition).where(PlayerAcquisition.user_id == user_id))


# ------------------------------------------------------------ viral events
VIRAL_MIN_INTERVAL = timedelta(seconds=90)


def viral_interval(stats: PlayerStats) -> timedelta:
    """Series B ("viral rush") halves the time between viral moments."""
    if funding_perks(stats.funding_round or 0)["viral_rush"]:
        return timedelta(seconds=VIRAL_RUSH_INTERVAL)
    return VIRAL_MIN_INTERVAL


def upgrade_price_factor(stats: PlayerStats) -> float:
    """Seed round: upgrades cost less for the rest of the run."""
    return 1.0 - funding_perks(stats.funding_round or 0)["upgrade_discount"]
FRENZY_SECONDS = 20
FRENZY_MULT = 7.0
VIRAL_CASH_SECONDS = 120  # instant reward = 2 min of production (+40 clicks)
