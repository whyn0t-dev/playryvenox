"""Startup acquisitions: buy out a startup, then integrate it level by level.

Each startup boosts one part of the game (clicks, income, campaigns, viral
moments, offline earnings, daily bonus, or everything). They belong to the
current run: prestige sells them with the rest of the company.

Purchases run under the player_stats row lock (game_logic.lock_stats), like
upgrades, so parallel requests cannot double-spend.
"""
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from dependencies import get_current_user
from economy import ACQUISITIONS, ACQUISITIONS_BY_ID, acquisition_bonuses, acquisition_cost
from game_logic import (
    acquisition_levels,
    check_achievements,
    effective_click_power,
    effective_passive_income,
    lock_stats,
    refresh_multipliers,
)
from models import PlayerAcquisition, PlayerStats, User
from rate_limits import limiter

acquisition_router = APIRouter(prefix="/acquisitions", tags=["acquisitions"])


class BuyAcquisitionRequest(BaseModel):
    startup_id: str


def acquisitions_payload(stats: PlayerStats, levels: dict[str, int]) -> dict:
    users = stats.current_users or 0
    total = stats.total_users_generated or 0
    items = []
    for a in ACQUISITIONS:
        level = min(levels.get(a["id"], 0), a["max_level"])
        maxed = level >= a["max_level"]
        cost = None if maxed else acquisition_cost(a, level)
        items.append({
            "id": a["id"],
            "effect": a["effect"],
            "per_level": a["per_level"],
            "frenzy_add": a.get("frenzy_add", 0),
            "level": level,
            "max_level": a["max_level"],
            "cost": cost,
            "unlock_total": a["unlock_total"],
            "unlocked": total >= a["unlock_total"] or level > 0,
            "can_afford": cost is not None and users >= cost,
        })
    return {
        "startups": items,
        "bonuses": acquisition_bonuses(levels),
        "current_users": round(users, 2),
        "click_power": round(effective_click_power(stats), 2),
        "passive_income": round(effective_passive_income(stats), 2),
        "offline_cap_hours": stats.offline_cap_hours,
    }


@acquisition_router.get("/state")
@limiter.limit("60/minute")
async def get_acquisitions(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stats, _ = await lock_stats(db, user.id)
    levels = await acquisition_levels(db, user.id)
    await db.commit()
    return acquisitions_payload(stats, levels)


@acquisition_router.post("/buy")
@limiter.limit("60/minute")
async def buy_acquisition(
    request: Request,
    data: BuyAcquisitionRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Buy out a startup (level 0 -> 1) or integrate it one level further."""
    acq = ACQUISITIONS_BY_ID.get(data.startup_id)
    if not acq:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid startup")

    stats, _ = await lock_stats(db, user.id)  # row lock: no double spend
    levels = await acquisition_levels(db, user.id)
    level = levels.get(acq["id"], 0)

    def refuse(detail: str):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)

    try:
        if level == 0 and (stats.total_users_generated or 0) < acq["unlock_total"]:
            refuse("Startup locked")
        if level >= acq["max_level"]:
            refuse("Already at max level")
        cost = acquisition_cost(acq, level)
        if (stats.current_users or 0) < cost:
            refuse(f"Not enough users. Need {cost:.0f}, have {stats.current_users:.0f}")
    except HTTPException:
        await db.commit()  # persist passive income, release the lock
        raise

    stats.current_users -= cost
    await db.execute(
        pg_insert(PlayerAcquisition.__table__)
        .values(user_id=user.id, startup_id=acq["id"], level=level + 1)
        .on_conflict_do_update(index_elements=["user_id", "startup_id"], set_={"level": level + 1})
    )
    levels[acq["id"]] = level + 1
    await refresh_multipliers(db, stats)
    unlocked = await check_achievements(db, stats)
    await db.commit()
    return {
        "success": True,
        "startup_id": acq["id"],
        "new_level": level + 1,
        "cost": cost,
        "achievements_unlocked": unlocked,
        **acquisitions_payload(stats, levels),
    }
