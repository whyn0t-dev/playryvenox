from dotenv import load_dotenv
from pathlib import Path

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

import asyncio
import secrets
import logging
import os
import re
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response, status
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.middleware.cors import CORSMiddleware

from acquisitions import acquisition_router
from campaigns import campaign_router, campaign_summary, cancel_all_campaigns, collect_before_prestige
from expansion import expansion_router
from funding import funding_router
from database import AsyncSessionLocal, Base, engine, get_db
from dependencies import get_current_user, supabase
from economy import (
    COST_GROWTH,
    MILESTONES,
    PRESTIGE_BONUS_PER_POINT,
    PRESTIGE_MIN_TOTAL,
    UPGRADES,
    bulk_cost,
    daily_reward,
    max_affordable,
    milestone_multiplier,
    next_milestone,
    upgrade_cost,
    upgrade_output,
)
from game_logic import (
    FRENZY_MULT,
    FRENZY_SECONDS,
    VIRAL_CASH_SECONDS,
    aware,
    check_achievements,
    crossed_click_or_total_target,
    current_click_value,
    frenzy_active,
    refresh_multipliers,
    upgrade_levels,
    consume_clicks,
    effective_click_power,
    effective_passive_income,
    list_achievements,
    lock_stats,
    prestige_gain,
    prestige_multiplier,
    recalculate_player_stats,
    reset_acquisitions,
    reset_upgrades,
    upgrade_price_factor,
    utc_now,
    viral_interval,
)
from rate_limits import limiter
from migrations import run_migrations
from models import (
    BaseBuilding,
    BaseStats,
    PlayerAchievement,
    PlayerAcquisition,
    PlayerCampaign,
    PlayerStats,
    PlayerUpgrade,
    Upgrade,
    User,
    UserTransfer,
)
from platform_routes import platform_router, public_user

# ===========================================
# CONFIGURATION
# ===========================================
ENVIRONMENT = os.environ.get("ENV", "development")
IS_PRODUCTION = ENVIRONMENT == "production"

# ===========================================
# PASSWORD & SECURITY UTILITIES
# ===========================================



def validate_password_strength(password: str) -> tuple[bool, str]:
    """Validate password meets security requirements"""
    if len(password) < 8:
        return False, "Password must be at least 8 characters"
    if len(password) > 128:
        return False, "Password must not exceed 128 characters"
    if not re.search(r"[a-zA-Z]", password):
        return False, "Password must contain at least one letter"
    if not re.search(r"\d", password):
        return False, "Password must contain at least one number"
    return True, ""


def validate_username(username: str) -> tuple[bool, str]:
    """Validate username format"""
    if len(username) < 3:
        return False, "Username must be at least 3 characters"
    if len(username) > 30:
        return False, "Username must not exceed 30 characters"
    if not re.match(r"^[a-zA-Z0-9_]+$", username):
        return False, "Username can only contain letters, numbers, and underscores"
    return True, ""




# ===========================================
# PYDANTIC MODELS WITH VALIDATION
# ===========================================
class UserRegister(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    email: EmailStr
    password: str
    username: str

    @field_validator("password")
    @classmethod
    def validate_password(cls, v):
        valid, msg = validate_password_strength(v)
        if not valid:
            raise ValueError(msg)
        return v

    @field_validator("username")
    @classmethod
    def validate_username(cls, v):
        valid, msg = validate_username(v)
        if not valid:
            raise ValueError(msg)
        return v


class UserLogin(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    email: EmailStr
    password: str


class BuyUpgradeRequest(BaseModel):
    upgrade_id: str
    # 1..100 levels, or "max" (as many as affordable)
    quantity: int | str = 1

    @field_validator("quantity")
    @classmethod
    def validate_quantity(cls, v):
        if v == "max":
            return v
        try:
            n = int(v)
        except (TypeError, ValueError):
            raise ValueError("Invalid quantity")
        if not 1 <= n <= 100:
            raise ValueError("Invalid quantity")
        return n

    @field_validator("upgrade_id")
    @classmethod
    def validate_upgrade_id(cls, v):
        if not v or len(v) > 50:
            raise ValueError("Invalid upgrade ID")
        if not re.match(r"^[a-z_]+$", v):
            raise ValueError("Invalid upgrade ID format")
        return v


class TransferUsersRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    recipient_username: str
    amount: float

    @field_validator("recipient_username")
    @classmethod
    def validate_recipient_username(cls, v):
        valid, msg = validate_username(v)
        if not valid:
            raise ValueError(msg)
        return v

    @field_validator("amount")
    @classmethod
    def validate_amount(cls, v):
        if v <= 0:
            raise ValueError("Amount must be greater than 0")
        if v > 1000:
            raise ValueError("Maximum transfer is 1000")
        return round(v, 2)


# ===========================================
# GAME CONSTANTS
# ===========================================
# Upgrade catalogue and costs live in economy.py (synced to the DB at startup).

# ===========================================
# TRANSFER CONSTANTS
# ===========================================
TRANSFER_MAX_AMOUNT = 1000
TRANSFER_WINDOW_DAYS = 5
TRANSFER_FEE_PERCENT = 0.30  # 30%
TRANSFER_MIN_LEVEL = 20  # was 500 (~2500 upgrade levels: unreachable)


calculate_upgrade_cost = upgrade_cost


# ===========================================
# DAILY BONUS CONSTANTS
# ===========================================
DAILY_BONUS_COOLDOWN_HOURS = 24
MAX_STREAK_DAYS = 7  # Streak resets after day 7


def calculate_daily_bonus(stats: PlayerStats, streak: int) -> int:
    """Next reward for a player whose current streak is `streak`: scales with
    production (5 min of income + 50 clicks per streak unit), x10 on day 7."""
    streak_day = min(streak + 1, MAX_STREAK_DAYS)
    base = daily_reward(effective_passive_income(stats), effective_click_power(stats), streak_day)
    return int(base * (1 + (stats.daily_bonus or 0)))  # loyalty app acquisition


def get_daily_bonus_status(stats: PlayerStats) -> dict:
    """Get the status of daily bonus for a player"""
    now = datetime.now(timezone.utc)

    if stats.last_daily_claim is None:
        # Never claimed - available immediately
        return {
            "available": True,
            "seconds_until_available": 0,
            "current_streak": 0,
            "next_reward": calculate_daily_bonus(stats, 0),
            "total_claims": stats.total_daily_claims or 0,
        }

    last_claim = stats.last_daily_claim
    if last_claim.tzinfo is None:
        last_claim = last_claim.replace(tzinfo=timezone.utc)

    time_since_claim = now - last_claim
    cooldown = timedelta(hours=DAILY_BONUS_COOLDOWN_HOURS)
    streak_expiry = timedelta(hours=48)  # Streak breaks after 48 hours

    if time_since_claim >= cooldown:
        # Bonus is available
        # Check if streak should reset (more than 48 hours since last claim)
        if time_since_claim >= streak_expiry:
            current_streak = 0
        else:
            current_streak = stats.daily_streak or 0

        return {
            "available": True,
            "seconds_until_available": 0,
            "current_streak": current_streak,
            "next_reward": calculate_daily_bonus(stats, current_streak),
            "total_claims": stats.total_daily_claims or 0,
        }
    else:
        # Still on cooldown
        seconds_remaining = int((cooldown - time_since_claim).total_seconds())
        return {
            "available": False,
            "seconds_until_available": seconds_remaining,
            "current_streak": stats.daily_streak or 0,
            "next_reward": calculate_daily_bonus(stats, stats.daily_streak or 0),
            "total_claims": stats.total_daily_claims or 0,
        }




class ClickRequest(BaseModel):
    count: int = Field(default=1, ge=1, le=200)


# ===========================================
# SHARED HELPERS
# ===========================================
def effective_total_expr():
    """Leaderboard score in SQL: lifetime total + passive income earned since the
    last server calculation (capped by the player's offline cap), so idle players are ranked fairly
    without loading every player into memory."""
    elapsed = func.greatest(
        0,
        func.least(
            func.extract("epoch", func.now() - PlayerStats.last_calculated_at),
            func.coalesce(PlayerStats.offline_cap_hours, 8) * 3600,
        ),
    )
    income = PlayerStats.passive_income * func.coalesce(
        PlayerStats.passive_multiplier,
        1 + func.coalesce(PlayerStats.prestige_points, 0) * PRESTIGE_BONUS_PER_POINT,
    )
    return func.coalesce(PlayerStats.total_users_generated, 0) + income * elapsed


def prestige_info(stats: PlayerStats) -> dict:
    return {
        "points": stats.prestige_points or 0,
        "total_prestiges": stats.total_prestiges or 0,
        "multiplier": round(prestige_multiplier(stats), 2),
        "available_gain": prestige_gain(stats),
        "min_total": PRESTIGE_MIN_TOTAL,
        "bonus_per_point": PRESTIGE_BONUS_PER_POINT,
    }


def stats_payload(stats: PlayerStats) -> dict:
    return {
        "current_users": round(stats.current_users or 0, 2),
        "total_users_generated": round(stats.total_users_generated or 0, 2),
        "click_power": round(effective_click_power(stats), 2),
        "passive_income": round(effective_passive_income(stats), 2),
        "base_click_power": stats.click_power,
        "base_passive_income": stats.passive_income,
        "level": stats.level,
        "total_clicks": int(stats.total_clicks or 0),
        "prestige": prestige_info(stats),
        "synergy_pct": stats.synergy_pct or 0,
        "click_multiplier": round(stats.click_multiplier or 1, 4),
        "passive_multiplier": round(stats.passive_multiplier or 1, 4),
        "offline_cap_hours": stats.offline_cap_hours,
        "frenzy": frenzy_payload(stats),
    }


def frenzy_payload(stats: PlayerStats) -> dict | None:
    if not frenzy_active(stats):
        return None
    return {
        "mult": stats.frenzy_mult,
        "seconds_left": max(0, int((aware(stats.frenzy_until) - utc_now()).total_seconds())),
    }


def upgrade_payload(u: dict, level: int, users: float, price_factor: float = 1.0) -> dict:
    """price_factor < 1 when the seed round discount applies: base_cost is sent
    already discounted, so the client's price formulas stay identical."""
    base_cost = round(u["base_cost"] * price_factor, 4)
    cost = upgrade_cost(base_cost, level)
    return {
        "id": u["id"],
        "name": u["name"],
        "type": u["type"],
        "effect": u["effect"],
        "description": u["description"],
        "base_cost": base_cost,
        "level": level,
        "cost": cost,
        "can_afford": users >= cost,
        "output": upgrade_output(u, level) if u["type"] != "synergy" else u["effect"] * level,
        "milestone_mult": milestone_multiplier(level) if u["type"] != "synergy" else 1,
        "next_milestone": next_milestone(level) if u["type"] != "synergy" else None,
    }


# ===========================================
# APP
# ===========================================
app = FastAPI(
    title="Ryvenox Empire",
    version="2.0.0",
    docs_url="/api/docs" if not IS_PRODUCTION else None,
    redoc_url="/api/redoc" if not IS_PRODUCTION else None,
)

origins = [o.strip() for o in os.environ.get("CORS_ORIGINS", "").split(",") if o.strip()]
# CrazyGames serves uploaded games from *.crazygames.com / crazygames.* domains,
# and their QA tool from other subdomains: allow them by pattern.
CORS_ORIGIN_REGEX = os.environ.get(
    "CORS_ORIGIN_REGEX",
    r"https://([a-z0-9-]+\.)*(crazygames\.[a-z.]+|1001juegos\.com)$",
)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=False,  # auth uses the Authorization header, not cookies
    allow_origins=origins,
    allow_origin_regex=CORS_ORIGIN_REGEX or None,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

api_router = APIRouter(prefix="/api")
auth_router = APIRouter(prefix="/auth", tags=["auth"])
game_router = APIRouter(prefix="/game", tags=["game"])
daily_router = APIRouter(prefix="/daily", tags=["daily"])
transfer_router = APIRouter(prefix="/transfer", tags=["transfer"])
ads_router = APIRouter(prefix="/ads", tags=["ads"])


# ===========================================
# AUTH (email accounts are handled by Supabase on the frontend)
# ===========================================
@auth_router.post("/register")
@limiter.limit("10/minute")
async def register(request: Request, data: UserRegister):
    raise HTTPException(status_code=status.HTTP_410_GONE, detail="Use Supabase Auth signUp() from the frontend")


@auth_router.post("/login")
@limiter.limit("20/minute")
async def login(request: Request, data: UserLogin):
    raise HTTPException(status_code=status.HTTP_410_GONE, detail="Use Supabase Auth signInWithPassword() from the frontend")


@auth_router.post("/logout")
async def logout():
    return {"message": "Logout must be handled by Supabase on the frontend"}


@auth_router.get("/me")
async def get_me(user: User = Depends(get_current_user)):
    return {**public_user(user), "email": user.email, "role": user.role}


# ===========================================
# GAME
# ===========================================
@game_router.get("/state")
@limiter.limit("60/minute")
async def get_game_state(
    request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    stats, offline_earned = await lock_stats(db, user.id)
    unlocked = await check_achievements(db, stats)
    await db.commit()

    levels = await upgrade_levels(db, user.id)
    campaigns = await campaign_summary(db, user.id)
    users = stats.current_users or 0
    return {
        **stats_payload(stats),
        "upgrades": [upgrade_payload(u, levels.get(u["id"], 0), users, upgrade_price_factor(stats)) for u in UPGRADES],
        "economy": {"cost_growth": COST_GROWTH, "milestones": list(MILESTONES)},
        "offline_earned": round(offline_earned, 2),
        "welcome_back": welcome_back_payload(stats, offline_earned),
        "viral": viral_payload(stats),
        "campaigns": campaigns,
        "achievements_unlocked": unlocked,
        "server_time": utc_now().isoformat(),
    }


def welcome_back_payload(stats: PlayerStats, offline_earned: float) -> dict | None:
    """Shown as a 'welcome back' popup; can be doubled once with a rewarded ad."""
    if offline_earned < 1 or not stats.last_offline_at:
        return None
    return {
        "gain": round(offline_earned, 2),
        "can_double": not stats.offline_doubled,
        "cap_hours": stats.offline_cap_hours,
    }


def viral_payload(stats: PlayerStats) -> dict:
    last = aware(stats.last_viral_at)
    interval = viral_interval(stats)
    wait = 0 if not last else max(0, int((interval - (utc_now() - last)).total_seconds()))
    return {"seconds_until_available": wait, "interval": int(interval.total_seconds())}


@game_router.post("/click")
@limiter.limit("240/minute")
async def click(
    request: Request,
    data: ClickRequest | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Accepts a batch of clicks ({"count": n}); the client sends them about once
    per second. A server-side token bucket caps sustained speed at ~20 clicks/s,
    so auto-clickers gain nothing beyond a very fast human."""
    requested = data.count if data else 1
    stats, _ = await lock_stats(db, user.id)
    before = (stats.total_clicks or 0, stats.total_users_generated or 0)
    accepted = consume_clicks(stats, requested)
    gained = accepted * current_click_value(stats)
    stats.current_users += gained
    stats.total_users_generated += gained
    stats.total_clicks = (stats.total_clicks or 0) + accepted
    after = (stats.total_clicks, stats.total_users_generated)
    unlocked = await check_achievements(db, stats) if crossed_click_or_total_target(before, after) else []
    await db.commit()
    return {
        "accepted": accepted,
        "rejected": requested - accepted,
        "gained": round(gained, 2),
        "current_users": round(stats.current_users, 2),
        "total_users_generated": round(stats.total_users_generated, 2),
        "total_clicks": int(stats.total_clicks),
        "click_value": round(current_click_value(stats), 2),
        "frenzy": frenzy_payload(stats),
        "achievements_unlocked": unlocked,
    }


@game_router.post("/buy-upgrade")
@limiter.limit("120/minute")
async def buy_upgrade(
    request: Request,
    data: BuyUpgradeRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Buy 1..100 levels, or "max" (as many as affordable), in one transaction."""
    upgrade = next((u for u in UPGRADES if u["id"] == data.upgrade_id), None)
    if not upgrade:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid upgrade")

    stats, _ = await lock_stats(db, user.id)  # row lock: no double spend
    player_upgrade = (
        await db.execute(
            select(PlayerUpgrade).where(
                PlayerUpgrade.user_id == user.id, PlayerUpgrade.upgrade_id == upgrade["id"]
            )
        )
    ).scalar_one_or_none()
    current_level = player_upgrade.level if player_upgrade else 0

    factor = upgrade_price_factor(stats)
    base_cost = round(upgrade["base_cost"] * factor, 4)
    if data.quantity == "max":
        count = max_affordable(base_cost, current_level, stats.current_users)
    else:
        count = int(data.quantity)
    cost = bulk_cost(base_cost, current_level, count) if count else upgrade_cost(base_cost, current_level)

    if count <= 0 or stats.current_users < cost:
        await db.commit()  # persist passive income, release lock
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Not enough users. Need {cost:.0f}, have {stats.current_users:.0f}",
        )

    stats.current_users -= cost
    if player_upgrade:
        player_upgrade.level += count
    else:
        player_upgrade = PlayerUpgrade(user_id=user.id, upgrade_id=upgrade["id"], level=count)
        db.add(player_upgrade)
    new_level = player_upgrade.level
    milestone_reached = milestone_multiplier(new_level) > milestone_multiplier(current_level)

    await recalculate_player_stats(db, stats)
    unlocked = await check_achievements(db, stats)
    await db.commit()

    return {
        "success": True,
        "upgrade_id": upgrade["id"],
        "upgrade_name": upgrade["name"],
        "bought": count,
        "new_level": new_level,
        "cost": cost,
        "next_cost": upgrade_cost(base_cost, new_level),
        "milestone_reached": milestone_reached,
        "upgrade": upgrade_payload(upgrade, new_level, stats.current_users, factor),
        "current_users": round(stats.current_users, 2),
        "click_power": round(effective_click_power(stats), 2),
        "passive_income": round(effective_passive_income(stats), 2),
        "level": stats.level,
        "achievements_unlocked": unlocked,
    }


@game_router.get("/prestige")
async def get_prestige(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stats, _ = await lock_stats(db, user.id)
    await db.commit()
    return prestige_info(stats)


@game_router.post("/prestige")
@limiter.limit("5/minute")
async def do_prestige(
    request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    """Reset current users, upgrades, acquired startups, funding rounds and running campaigns for permanent
    prestige points (+10% click power and passive income each). Lifetime
    total, brand level — and therefore leaderboard rank — are kept."""
    stats, _ = await lock_stats(db, user.id)
    await collect_before_prestige(db, stats)  # finished campaigns are never lost
    gain = prestige_gain(stats)
    if gain < 1:
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Not enough progress to prestige yet",
        )
    stats.prestige_points = (stats.prestige_points or 0) + gain
    stats.total_prestiges = (stats.total_prestiges or 0) + 1
    stats.current_users = 0
    await reset_upgrades(db, user.id)
    await cancel_all_campaigns(db, user.id)  # their rewards were sized on the old run
    await reset_acquisitions(db, user.id)  # startups are sold with the company
    stats.funding_round = 0  # the new startup raises again from the seed
    await recalculate_player_stats(db, stats)
    await refresh_multipliers(db, stats)
    unlocked = await check_achievements(db, stats)
    await db.commit()
    return {"success": True, "gained_points": gain, **stats_payload(stats), "achievements_unlocked": unlocked}


@game_router.post("/viral")
@limiter.limit("10/minute")
async def claim_viral(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """A "viral moment" bubble the player caught. Server decides the reward:
    either a click frenzy (x7 for 20 s) or 2 minutes of production at once.
    The client only shows bubbles; the server enforces at most one per 90 s
    (45 s after a series B round)."""
    stats, _ = await lock_stats(db, user.id)
    now = utc_now()
    last = aware(stats.last_viral_at)
    interval = viral_interval(stats)
    if last and now - last < interval:
        await db.commit()
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too soon")
    stats.last_viral_at = now
    stats.total_virals = (stats.total_virals or 0) + 1
    if secrets.randbelow(2) == 0:
        mult = round(FRENZY_MULT + (stats.frenzy_bonus or 0), 2)  # meme studio acquisition
        stats.frenzy_until = now + timedelta(seconds=FRENZY_SECONDS)
        stats.frenzy_mult = mult
        result = {"type": "frenzy", "mult": mult, "seconds": FRENZY_SECONDS}
    else:
        reward = max(
            100.0,
            effective_passive_income(stats) * VIRAL_CASH_SECONDS + effective_click_power(stats) * 40,
        ) * (1 + (stats.viral_bonus or 0))
        stats.current_users += reward
        stats.total_users_generated += reward
        result = {"type": "cash", "reward": round(reward, 2)}
    unlocked = await check_achievements(db, stats)
    await db.commit()
    return {
        **result,
        "current_users": round(stats.current_users, 2),
        "next_in": int(interval.total_seconds()),
        "achievements_unlocked": unlocked,
    }


@api_router.get("/achievements")
async def get_achievements(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stats, _ = await lock_stats(db, user.id)
    unlocked = await check_achievements(db, stats)
    await db.commit()
    return {"achievements": await list_achievements(db, stats), "newly_unlocked": unlocked}


# ===========================================
# REWARDED ADS
# ===========================================
AD_BOOST_COOLDOWN = timedelta(minutes=5)
AD_BOOST_SECONDS_OF_INCOME = 600
AD_BOOST_MIN_CLICKS = 100
DAILY_DOUBLE_WINDOW = timedelta(minutes=30)


@ads_router.post("/boost")
@limiter.limit("6/minute")
async def ad_boost(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Reward for watching a rewarded video: 10 minutes of income (or 100 clicks'
    worth, whichever is larger). The server cannot see the ad itself, so a
    cooldown bounds what a forged request could ever earn."""
    stats, _ = await lock_stats(db, user.id)
    now = utc_now()
    last = stats.last_ad_boost_at
    if last is not None and last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    if last and now - last < AD_BOOST_COOLDOWN:
        await db.commit()
        wait = int((AD_BOOST_COOLDOWN - (now - last)).total_seconds())
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=f"Boost available in {wait}s")
    reward = max(
        effective_passive_income(stats) * AD_BOOST_SECONDS_OF_INCOME,
        effective_click_power(stats) * AD_BOOST_MIN_CLICKS,
    )
    stats.current_users += reward
    stats.total_users_generated += reward
    stats.last_ad_boost_at = now
    await db.commit()
    return {
        "reward": round(reward, 2),
        "current_users": round(stats.current_users, 2),
        "cooldown_seconds": int(AD_BOOST_COOLDOWN.total_seconds()),
    }


@ads_router.post("/offline-double")
@limiter.limit("6/minute")
async def double_offline(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Rewarded ad on the welcome-back popup: earn the offline gain again, once,
    within 10 minutes of coming back."""
    stats, _ = await lock_stats(db, user.id)
    last = aware(stats.last_offline_at)
    if not last or stats.offline_doubled or (stats.last_offline_gain or 0) <= 0 or utc_now() - last > timedelta(minutes=10):
        await db.commit()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Nothing to double")
    extra = stats.last_offline_gain
    stats.current_users += extra
    stats.total_users_generated += extra
    stats.offline_doubled = True
    await db.commit()
    return {"extra_reward": round(extra, 2), "current_users": round(stats.current_users, 2)}


@ads_router.get("/boost")
async def ad_boost_status(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stats, _ = await lock_stats(db, user.id)
    await db.commit()
    now = utc_now()
    last = stats.last_ad_boost_at
    if last is not None and last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    wait = 0 if not last else max(0, int((AD_BOOST_COOLDOWN - (now - last)).total_seconds()))
    return {
        "available": wait == 0,
        "seconds_until_available": wait,
        "next_reward": round(
            max(
                effective_passive_income(stats) * AD_BOOST_SECONDS_OF_INCOME,
                effective_click_power(stats) * AD_BOOST_MIN_CLICKS,
            ),
            2,
        ),
    }


# ===========================================
# LEADERBOARD (guests are not ranked)
# ===========================================
async def leaderboard_rows(db: AsyncSession, skip: int, limit: int):
    score = effective_total_expr().label("score")
    rows = (
        await db.execute(
            select(User.username, User.avatar_url, User.platform, PlayerStats.level,
                   PlayerStats.prestige_points, score)
            .join(User, User.id == PlayerStats.user_id)
            .where(User.is_guest.is_(False))
            .order_by(score.desc(), PlayerStats.user_id)
            .offset(skip)
            .limit(limit)
        )
    ).all()
    return [
        {
            "rank": skip + i + 1,
            "username": r.username,
            "avatar_url": r.avatar_url,
            "platform": r.platform or "web",
            "total_users_generated": round(float(r.score or 0), 2),
            "level": r.level,
            "prestige_points": r.prestige_points or 0,
        }
        for i, r in enumerate(rows)
    ]


@api_router.get("/leaderboard")
@limiter.limit("30/minute")
async def get_leaderboard(request: Request, page: int = 1, limit: int = 10, db: AsyncSession = Depends(get_db)):
    page = max(1, min(page, 1000))
    limit = max(1, min(limit, 100))
    total = (
        await db.execute(
            select(func.count()).select_from(PlayerStats)
            .join(User, User.id == PlayerStats.user_id)
            .where(User.is_guest.is_(False))
        )
    ).scalar() or 0
    return {
        "players": await leaderboard_rows(db, (page - 1) * limit, limit),
        "total": total,
        "page": page,
        "pages": max(1, (total + limit - 1) // limit),
    }


@api_router.get("/leaderboard/top10")
@limiter.limit("60/minute")
async def get_top10(request: Request, db: AsyncSession = Depends(get_db)):
    return await leaderboard_rows(db, 0, 10)


# ===========================================
# PROFILE
# ===========================================
@api_router.get("/profile")
async def get_profile(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stats, _ = await lock_stats(db, user.id)
    await db.commit()

    rank = None
    if not user.is_guest:
        my_score = (
            await db.execute(select(effective_total_expr()).where(PlayerStats.user_id == user.id))
        ).scalar() or 0
        higher = (
            await db.execute(
                select(func.count()).select_from(PlayerStats)
                .join(User, User.id == PlayerStats.user_id)
                .where(User.is_guest.is_(False), effective_total_expr() > my_score)
            )
        ).scalar() or 0
        rank = higher + 1

    total_upgrades = (
        await db.execute(select(func.sum(PlayerUpgrade.level)).where(PlayerUpgrade.user_id == user.id))
    ).scalar() or 0
    achievements = (
        await db.execute(
            select(func.count()).select_from(PlayerAchievement).where(PlayerAchievement.user_id == user.id)
        )
    ).scalar() or 0

    return {
        **public_user(user),
        "email": user.email,
        **stats_payload(stats),
        "rank": rank,
        "total_upgrades": int(total_upgrades),
        "achievements_unlocked": int(achievements),
        "daily_streak": stats.daily_streak or 0,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


@api_router.delete("/profile", status_code=status.HTTP_204_NO_CONTENT)
async def delete_profile(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    try:
        if (user.platform or "web") == "web" and user.email:
            await asyncio.to_thread(supabase.auth.admin.delete_user, str(user.id))
        for table, cond in (
            (PlayerAchievement.__table__, PlayerAchievement.user_id == user.id),
            (BaseBuilding.__table__, BaseBuilding.user_id == user.id),
            (BaseStats.__table__, BaseStats.user_id == user.id),
            (PlayerCampaign.__table__, PlayerCampaign.user_id == user.id),
            (PlayerAcquisition.__table__, PlayerAcquisition.user_id == user.id),
            (PlayerUpgrade.__table__, PlayerUpgrade.user_id == user.id),
            (UserTransfer.__table__, (UserTransfer.sender_id == user.id) | (UserTransfer.recipient_id == user.id)),
            (PlayerStats.__table__, PlayerStats.user_id == user.id),
            (User.__table__, User.id == user.id),
        ):
            await db.execute(table.delete().where(cond))
        await db.commit()
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except Exception as e:
        await db.rollback()
        logger.error(f"Delete profile error for user {user.id}: {e}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Unable to delete profile")


# ===========================================
# DAILY BONUS
# ===========================================
@daily_router.get("/status")
async def get_daily_status(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stats, _ = await lock_stats(db, user.id)
    await db.commit()
    st = get_daily_bonus_status(stats)
    last = stats.last_daily_claim
    if last is not None and last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    can_double = bool(
        last and not stats.daily_doubled and (stats.last_daily_reward or 0) > 0
        and utc_now() - last < DAILY_DOUBLE_WINDOW
    )
    return {
        "available": st["available"],
        "seconds_until_available": st["seconds_until_available"],
        "current_streak": st["current_streak"],
        "next_streak": min(st["current_streak"] + 1, MAX_STREAK_DAYS) if st["available"] else st["current_streak"],
        "next_reward": st["next_reward"],
        "total_claims": st["total_claims"],
        "max_streak": MAX_STREAK_DAYS,
        "can_double": can_double,
        "last_reward": round(stats.last_daily_reward or 0, 2),
    }


@daily_router.post("/claim")
@limiter.limit("5/minute")
async def claim_daily_bonus(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stats, _ = await lock_stats(db, user.id)  # row lock: cannot be claimed twice in parallel
    bonus_status = get_daily_bonus_status(stats)
    if not bonus_status["available"]:
        await db.commit()
        h = bonus_status["seconds_until_available"] // 3600
        m = (bonus_status["seconds_until_available"] % 3600) // 60
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Daily bonus not available yet. Come back in {h}h {m}m.",
        )

    reward = bonus_status["next_reward"]
    new_streak = bonus_status["current_streak"] + 1
    if new_streak > MAX_STREAK_DAYS:
        new_streak = 1

    stats.current_users += reward
    stats.total_users_generated += reward
    stats.last_daily_claim = utc_now()
    stats.daily_streak = new_streak
    stats.total_daily_claims = (stats.total_daily_claims or 0) + 1
    stats.last_daily_reward = reward
    stats.daily_doubled = False
    unlocked = await check_achievements(db, stats)
    await db.commit()

    return {
        "success": True,
        "reward": reward,
        "new_streak": new_streak,
        "total_claims": stats.total_daily_claims,
        "current_users": round(stats.current_users, 2),
        "next_reward": calculate_daily_bonus(stats, new_streak),
        "next_available_in": DAILY_BONUS_COOLDOWN_HOURS * 3600,
        "can_double": True,
        "achievements_unlocked": unlocked,
    }


@daily_router.post("/double")
@limiter.limit("5/minute")
async def double_daily_bonus(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Rewarded ad: double today's daily bonus, once, within 30 min of claiming it."""
    stats, _ = await lock_stats(db, user.id)
    last = stats.last_daily_claim
    if last is not None and last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    if not last or stats.daily_doubled or (stats.last_daily_reward or 0) <= 0 or utc_now() - last >= DAILY_DOUBLE_WINDOW:
        await db.commit()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Nothing to double")
    extra = stats.last_daily_reward
    stats.current_users += extra
    stats.total_users_generated += extra
    stats.daily_doubled = True
    await db.commit()
    return {"success": True, "extra_reward": round(extra, 2), "current_users": round(stats.current_users, 2)}


# ===========================================
# TRANSFERS (registered players only)
# ===========================================
async def _sent_in_window(db: AsyncSession, user_id) -> float:
    window_start = utc_now() - timedelta(days=TRANSFER_WINDOW_DAYS)
    return float(
        (
            await db.execute(
                select(func.coalesce(func.sum(UserTransfer.amount_sent), 0.0)).where(
                    UserTransfer.sender_id == user_id, UserTransfer.created_at >= window_start
                )
            )
        ).scalar()
        or 0.0
    )


@transfer_router.get("/status")
async def get_transfer_status(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    sent = await _sent_in_window(db, user.id)
    stats, _ = await lock_stats(db, user.id)
    await db.commit()
    return {
        "enabled": not user.is_guest,
        "min_level_required": TRANSFER_MIN_LEVEL,
        "current_level": stats.level,
        "can_send": (not user.is_guest) and stats.level >= TRANSFER_MIN_LEVEL,
        "window_days": TRANSFER_WINDOW_DAYS,
        "window_limit": TRANSFER_MAX_AMOUNT,
        "sent_in_window": round(sent, 2),
        "remaining_in_window": round(max(0.0, TRANSFER_MAX_AMOUNT - sent), 2),
        "fee_percent": int(TRANSFER_FEE_PERCENT * 100),
    }


@transfer_router.post("/send")
@limiter.limit("20/day")
async def send_users(
    request: Request,
    data: TransferUsersRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if user.is_guest:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Guests cannot send Users")

    recipient = (
        await db.execute(select(User).where(User.username == data.recipient_username))
    ).scalar_one_or_none()
    if not recipient or recipient.is_guest:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipient not found")
    if recipient.id == user.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You cannot send Users to yourself")

    # Lock both rows in a fixed order so two crossed transfers cannot deadlock.
    first, second = sorted([user.id, recipient.id], key=str)
    locked = {}
    for uid in (first, second):
        locked[uid], _ = await lock_stats(db, uid)
    sender_stats, recipient_stats = locked[user.id], locked[recipient.id]

    def fail(code, detail):
        return HTTPException(status_code=code, detail=detail)

    if sender_stats.level < TRANSFER_MIN_LEVEL:
        await db.commit()
        raise fail(status.HTTP_403_FORBIDDEN, f"You must be at least level {TRANSFER_MIN_LEVEL} to send Users")

    total_sent = await _sent_in_window(db, user.id)
    if total_sent + data.amount > TRANSFER_MAX_AMOUNT:
        await db.commit()
        remaining = max(0.0, TRANSFER_MAX_AMOUNT - total_sent)
        raise fail(
            status.HTTP_400_BAD_REQUEST,
            f"Transfer limit exceeded. You can still send {remaining:.2f} Users in the current {TRANSFER_WINDOW_DAYS}-day window.",
        )
    if sender_stats.current_users < data.amount:
        await db.commit()
        raise fail(
            status.HTTP_400_BAD_REQUEST,
            f"Not enough Users. Have {sender_stats.current_users:.2f}, need {data.amount:.2f}",
        )

    fee_amount = round(data.amount * TRANSFER_FEE_PERCENT, 2)
    amount_received = round(data.amount - fee_amount, 2)
    sender_stats.current_users -= data.amount
    recipient_stats.current_users += amount_received
    db.add(
        UserTransfer(
            sender_id=user.id, recipient_id=recipient.id, amount_sent=data.amount,
            fee_amount=fee_amount, amount_received=amount_received,
        )
    )
    await db.commit()

    return {
        "success": True,
        "recipient_username": recipient.username,
        "amount_sent": round(data.amount, 2),
        "fee_amount": fee_amount,
        "amount_received": amount_received,
        "sender_current_users": round(sender_stats.current_users, 2),
        "window_limit": TRANSFER_MAX_AMOUNT,
        "window_days": TRANSFER_WINDOW_DAYS,
        "remaining_in_window": round(max(0.0, TRANSFER_MAX_AMOUNT - (total_sent + data.amount)), 2),
    }



@transfer_router.get("/history")
async def get_transfer_history(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    sent_result = await db.execute(
        select(UserTransfer, User.username)
        .join(User, User.id == UserTransfer.recipient_id)
        .where(UserTransfer.sender_id == user.id)
        .order_by(UserTransfer.created_at.desc())
        .limit(20)
    )
    sent_rows = sent_result.all()

    received_result = await db.execute(
        select(UserTransfer, User.username)
        .join(User, User.id == UserTransfer.sender_id)
        .where(UserTransfer.recipient_id == user.id)
        .order_by(UserTransfer.created_at.desc())
        .limit(20)
    )
    received_rows = received_result.all()

    return {
        "sent": [
            {
                "to_username": username,
                "amount_sent": round(transfer.amount_sent, 2),
                "fee_amount": round(transfer.fee_amount, 2),
                "amount_received": round(transfer.amount_received, 2),
                "created_at": transfer.created_at.isoformat(),
            }
            for transfer, username in sent_rows
        ],
        "received": [
            {
                "from_username": username,
                "amount_sent": round(transfer.amount_sent, 2),
                "fee_amount": round(transfer.fee_amount, 2),
                "amount_received": round(transfer.amount_received, 2),
                "created_at": transfer.created_at.isoformat(),
            }
            for transfer, username in received_rows
        ],
    }


# ===========================================
# INCLUDE ROUTERS & MIDDLEWARE
# ===========================================
# Health check
@api_router.get("/health")
async def health_check():
    return {"status": "healthy", "environment": ENVIRONMENT}


# Root endpoint
@api_router.get("/")
async def root():
    return {
        "message": "Ryvenox Empire API",
        "version": "1.0.0",
        "database": "PostgreSQL/Supabase",
    }




api_router.include_router(auth_router)
api_router.include_router(game_router)
api_router.include_router(daily_router)
api_router.include_router(transfer_router)
api_router.include_router(ads_router)
api_router.include_router(platform_router)
api_router.include_router(campaign_router)
api_router.include_router(acquisition_router)
api_router.include_router(expansion_router)
api_router.include_router(funding_router)
app.include_router(api_router)


# ===========================================
# STARTUP
# ===========================================
@app.on_event("startup")
async def startup():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    await run_migrations(engine)

    # Upgrade catalogue is defined in economy.py: upsert it so balance changes
    # ship with the code. Player levels (player_upgrades) are never touched.
    async with AsyncSessionLocal() as db:
        for u in UPGRADES:
            values = {k: u[k] for k in ("id", "name", "type", "effect", "base_cost", "description", "sort_order")}
            await db.execute(
                pg_insert(Upgrade.__table__)
                .values(**values)
                .on_conflict_do_update(index_elements=["id"], set_={k: v for k, v in values.items() if k != "id"})
            )
        await db.commit()

    logger.info(f"Database initialized (Environment: {ENVIRONMENT})")
