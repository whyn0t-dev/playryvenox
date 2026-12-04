"""Marketing campaigns (replace the old 3D base).

A campaign is launched in a free slot: its cost is paid at once and its reward
is fixed at launch (both in seconds of the player's production at that time).
When the timer ends the player collects the reward plus brand XP. Brand level
is permanent and gives +click / +passive / offline hours / extra slots.

Every mutation runs under the player_stats row lock (game_logic.lock_stats),
so parallel requests cannot double-spend or launch twice in the same slot.
"""
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from dependencies import get_current_user
from economy import (
    BRAND_MAX_LEVEL,
    BRAND_SLOT_LEVELS,
    CAMPAIGNS,
    CAMPAIGNS_BY_ID,
    brand_bonuses,
    brand_level,
    brand_xp_for_level,
    campaign_price,
    campaign_rate,
    funding_perks,
)
from game_logic import (
    aware,
    check_achievements,
    effective_click_power,
    effective_passive_income,
    lock_stats,
    refresh_multipliers,
    utc_now,
)
from models import PlayerCampaign, PlayerStats, User
from rate_limits import limiter

campaign_router = APIRouter(prefix="/campaigns", tags=["campaigns"])


class LaunchRequest(BaseModel):
    campaign_id: str


def current_rate(stats: PlayerStats) -> float:
    return campaign_rate(effective_passive_income(stats), effective_click_power(stats))


def slot_count(stats: PlayerStats) -> int:
    """Brand level slots + 1 after a series A round."""
    return brand_bonuses(brand_level(stats.brand_xp or 0))["slots"] + funding_perks(stats.funding_round or 0)["campaign_slots"]


def duration_for(stats: PlayerStats, campaign: dict) -> int:
    """After the IPO, campaigns last half as long (same cost and reward)."""
    return int(campaign["duration"] / funding_perks(stats.funding_round or 0)["campaign_speed"])


def price_for(stats: PlayerStats, campaign: dict) -> tuple[float, float]:
    """(cost, reward) right now, including the ad network bonus on rewards."""
    cost, reward = campaign_price(campaign, current_rate(stats))
    return cost, round(reward * (1 + (stats.campaign_bonus or 0)), 2)


def brand_payload(stats: PlayerStats) -> dict:
    xp = stats.brand_xp or 0
    level = brand_level(xp)
    nxt = level + 1 if level < BRAND_MAX_LEVEL else None
    return {
        "level": level,
        "xp": xp,
        "level_xp": brand_xp_for_level(level),
        "next_level_xp": brand_xp_for_level(nxt) if nxt else None,
        "max_level": BRAND_MAX_LEVEL,
        "bonuses": brand_bonuses(level),
        "next_bonuses": brand_bonuses(nxt) if nxt else None,
        "slot_levels": list(BRAND_SLOT_LEVELS),
    }


def running_payload(row: PlayerCampaign, now) -> dict:
    ends = aware(row.ends_at)
    started = aware(row.started_at)
    return {
        "slot": row.slot,
        "campaign_id": row.campaign_id,
        "reward": round(row.reward, 2),
        "xp": row.xp,
        "duration": int((ends - started).total_seconds()),
        "seconds_left": max(0, int((ends - now).total_seconds() + 0.999)),
        "ready": ends <= now,
    }


async def running_campaigns(db: AsyncSession, user_id) -> list[PlayerCampaign]:
    return list(
        (
            await db.execute(
                select(PlayerCampaign).where(PlayerCampaign.user_id == user_id).order_by(PlayerCampaign.slot)
            )
        ).scalars().all()
    )


def state_payload(stats: PlayerStats, rows: list[PlayerCampaign]) -> dict:
    now = utc_now()
    total = stats.total_users_generated or 0
    users = stats.current_users or 0
    slots = slot_count(stats)
    catalog = []
    for c in CAMPAIGNS:
        cost, reward = price_for(stats, c)
        catalog.append({
            "id": c["id"],
            "duration": duration_for(stats, c),
            "cost": cost,
            "reward": reward,
            "xp": c["xp"],
            "unlock_total": c["unlock_total"],
            "unlocked": total >= c["unlock_total"],
            "can_afford": users >= cost,
        })
    return {
        "catalog": catalog,
        "running": [running_payload(r, now) for r in rows],
        "slots": slots,
        "free_slots": max(0, slots - len(rows)),
        "brand": brand_payload(stats),
        "current_users": round(users, 2),
        "click_power": round(effective_click_power(stats), 2),
        "passive_income": round(effective_passive_income(stats), 2),
    }


async def campaign_summary(db: AsyncSession, user_id) -> dict:
    """Small summary for /game/state (tab badge): ready count and next end."""
    rows = await running_campaigns(db, user_id)
    now = utc_now()
    ready = sum(1 for r in rows if aware(r.ends_at) <= now)
    waiting = [int((aware(r.ends_at) - now).total_seconds()) + 1 for r in rows if aware(r.ends_at) > now]
    return {"running": len(rows), "ready": ready, "next_ready_in": min(waiting) if waiting else None}


@campaign_router.get("/state")
@limiter.limit("60/minute")
async def get_campaigns(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stats, _ = await lock_stats(db, user.id)
    rows = await running_campaigns(db, user.id)
    await db.commit()
    return state_payload(stats, rows)


@campaign_router.post("/launch")
@limiter.limit("30/minute")
async def launch_campaign(
    request: Request,
    data: LaunchRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    campaign = CAMPAIGNS_BY_ID.get(data.campaign_id)
    if not campaign:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid campaign")

    stats, _ = await lock_stats(db, user.id)  # row lock: no double launch / spend
    rows = await running_campaigns(db, user.id)

    def refuse(detail: str):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)

    try:
        if (stats.total_users_generated or 0) < campaign["unlock_total"]:
            refuse("Campaign locked")
        slots = slot_count(stats)
        used = {r.slot for r in rows}
        free = next((s for s in range(slots) if s not in used), None)
        if free is None:
            refuse("No free campaign slot")
        cost, reward = price_for(stats, campaign)
        if (stats.current_users or 0) < cost:
            refuse(f"Not enough users. Need {cost:.0f}, have {stats.current_users:.0f}")
    except HTTPException:
        await db.commit()  # persist passive income, release the lock
        raise

    now = utc_now()
    stats.current_users -= cost
    row = PlayerCampaign(
        user_id=user.id,
        slot=free,
        campaign_id=campaign["id"],
        started_at=now,
        ends_at=now + timedelta(seconds=duration_for(stats, campaign)),
        cost=cost,
        reward=reward,
        xp=campaign["xp"],
    )
    db.add(row)
    await db.commit()
    return {"success": True, "launched": running_payload(row, now), **state_payload(stats, rows + [row])}


@campaign_router.post("/collect")
@limiter.limit("30/minute")
async def collect_campaigns(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Collect every finished campaign at once."""
    stats, _ = await lock_stats(db, user.id)
    rows = await running_campaigns(db, user.id)
    now = utc_now()
    done = [r for r in rows if aware(r.ends_at) <= now]
    if not done:
        await db.commit()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No finished campaign")

    gain = await collect_finished(db, stats, done)
    unlocked = await check_achievements(db, stats)
    await db.commit()

    remaining = [r for r in rows if r not in done]
    return {
        "success": True,
        "collected": len(done),
        "reward": round(gain["reward"], 2),
        "xp": gain["xp"],
        "level_up": gain["level_up"],
        "new_level": gain["new_level"],
        "achievements_unlocked": unlocked,
        **state_payload(stats, remaining),
    }


async def collect_finished(db: AsyncSession, stats: PlayerStats, done: list[PlayerCampaign]) -> dict:
    """Credit finished campaigns (reward + brand XP) and delete them. No commit."""
    level_before = brand_level(stats.brand_xp or 0)
    reward = sum(r.reward for r in done)
    xp = sum(r.xp for r in done)
    stats.current_users = (stats.current_users or 0) + reward
    stats.total_users_generated = (stats.total_users_generated or 0) + reward
    stats.brand_xp = (stats.brand_xp or 0) + xp
    stats.total_campaigns = (stats.total_campaigns or 0) + len(done)
    if done:
        await db.execute(
            delete(PlayerCampaign).where(
                PlayerCampaign.user_id == stats.user_id, PlayerCampaign.slot.in_([r.slot for r in done])
            )
        )
    level_after = brand_level(stats.brand_xp)
    if level_after != level_before:
        await refresh_multipliers(db, stats)
    return {"reward": reward, "xp": xp, "level_up": level_after > level_before, "new_level": level_after}


async def collect_before_prestige(db: AsyncSession, stats: PlayerStats) -> None:
    """Prestige: finished-but-uncollected campaigns are credited first (their
    users count in the lifetime total and their XP is kept). No commit."""
    rows = await running_campaigns(db, stats.user_id)
    now = utc_now()
    done = [r for r in rows if aware(r.ends_at) <= now]
    if done:
        await collect_finished(db, stats, done)


async def cancel_all_campaigns(db: AsyncSession, user_id) -> None:
    """Used by prestige: running campaigns are lost (no refund). No commit."""
    await db.execute(delete(PlayerCampaign).where(PlayerCampaign.user_id == user_id))
