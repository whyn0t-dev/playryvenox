"""World expansion: open new regions one after the other, from the European HQ.

Regions are permanent (kept through prestige) and each adds a bonus to click
power and income. The next region needs a lifetime-users threshold and costs
users. Purchases run under the player_stats row lock (game_logic.lock_stats).
"""
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from dependencies import get_current_user
from economy import HQ_REGION, REGIONS, expansion_bonus
from game_logic import check_achievements, effective_click_power, effective_passive_income, lock_stats, refresh_multipliers
from models import PlayerStats, User
from rate_limits import limiter

expansion_router = APIRouter(prefix="/expansion", tags=["expansion"])


def expansion_payload(stats: PlayerStats) -> dict:
    opened = min(stats.regions_open or 0, len(REGIONS))
    total = stats.total_users_generated or 0
    users = stats.current_users or 0
    regions = []
    for i, r in enumerate(REGIONS):
        state = "open" if i < opened else ("next" if i == opened else "later")
        regions.append({
            "id": r["id"],
            "bonus": r["bonus"],
            "cost": r["cost"],
            "unlock_total": r["unlock_total"],
            "state": state,
            "reachable": state == "next" and total >= r["unlock_total"],
            "can_afford": state == "next" and total >= r["unlock_total"] and users >= r["cost"],
        })
    return {
        "hq": HQ_REGION,
        "regions": regions,
        "regions_open": opened,
        "total_bonus": expansion_bonus(opened),
        "current_users": round(users, 2),
        "total_users_generated": round(total, 2),
        "click_power": round(effective_click_power(stats), 2),
        "passive_income": round(effective_passive_income(stats), 2),
    }


@expansion_router.get("/state")
@limiter.limit("60/minute")
async def get_expansion(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stats, _ = await lock_stats(db, user.id)
    await db.commit()
    return expansion_payload(stats)


@expansion_router.post("/open")
@limiter.limit("30/minute")
async def open_region(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Open the next region of the expansion path."""
    stats, _ = await lock_stats(db, user.id)  # row lock: one region per payment
    opened = stats.regions_open or 0
    try:
        if opened >= len(REGIONS):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Every region is already open")
        region = REGIONS[opened]
        if (stats.total_users_generated or 0) < region["unlock_total"]:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Region locked")
        if (stats.current_users or 0) < region["cost"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Not enough users. Need {region['cost']:.0f}, have {stats.current_users:.0f}",
            )
    except HTTPException:
        await db.commit()  # persist passive income, release the lock
        raise

    stats.current_users -= region["cost"]
    stats.regions_open = opened + 1
    await refresh_multipliers(db, stats)
    unlocked = await check_achievements(db, stats)
    await db.commit()
    return {"success": True, "opened": region["id"], "achievements_unlocked": unlocked, **expansion_payload(stats)}
