"""Funding rounds: seed -> series A -> B -> C -> IPO, raised one after the other.

A round can be raised once the startup's production ("valuation" = income +
2 clicks/s, the same rate campaigns use) reaches its threshold. Raising pays
cash (seconds of production), adds a multiplier to click power and income,
and unlocks a perk. Rounds belong to the current run: prestige resets them.
Mutations run under the player_stats row lock (game_logic.lock_stats).
"""
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from campaigns import current_rate
from database import get_db
from dependencies import get_current_user
from economy import FUNDING_ROUNDS, funding_perks
from game_logic import check_achievements, effective_click_power, effective_passive_income, lock_stats, refresh_multipliers
from models import PlayerStats, User
from rate_limits import limiter

funding_router = APIRouter(prefix="/funding", tags=["funding"])


def funding_payload(stats: PlayerStats) -> dict:
    done = min(stats.funding_round or 0, len(FUNDING_ROUNDS))
    rate = current_rate(stats)
    rounds = []
    for i, r in enumerate(FUNDING_ROUNDS):
        state = "raised" if i < done else ("next" if i == done else "later")
        rounds.append({
            "id": r["id"],
            "min_rate": r["min_rate"],
            "bonus": r["bonus"],
            "cash": round(r["cash_seconds"] * rate, 2) if state == "next" else None,
            "cash_seconds": r["cash_seconds"],
            "perk": r["perk"],
            "state": state,
            "ready": state == "next" and rate >= r["min_rate"],
        })
    return {
        "rounds": rounds,
        "raised": done,
        "valuation_rate": round(rate, 2),
        "perks": funding_perks(done),
        "current_users": round(stats.current_users or 0, 2),
        "click_power": round(effective_click_power(stats), 2),
        "passive_income": round(effective_passive_income(stats), 2),
    }


@funding_router.get("/state")
@limiter.limit("60/minute")
async def get_funding(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stats, _ = await lock_stats(db, user.id)
    await db.commit()
    return funding_payload(stats)


@funding_router.post("/raise")
@limiter.limit("20/minute")
async def raise_round(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Raise the next funding round if the startup is valued enough."""
    stats, _ = await lock_stats(db, user.id)  # row lock: one round per request
    done = stats.funding_round or 0
    try:
        if done >= len(FUNDING_ROUNDS):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Every round is already raised")
        rnd = FUNDING_ROUNDS[done]
        rate = current_rate(stats)
        if rate < rnd["min_rate"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Valuation too low. Need {rnd['min_rate']:.0f}/s, have {rate:.0f}/s",
            )
    except HTTPException:
        await db.commit()  # persist passive income, release the lock
        raise

    cash = round(rnd["cash_seconds"] * rate, 2)  # sized on the valuation before the round
    stats.current_users = (stats.current_users or 0) + cash
    stats.total_users_generated = (stats.total_users_generated or 0) + cash
    stats.funding_round = done + 1
    await refresh_multipliers(db, stats)
    unlocked = await check_achievements(db, stats)
    await db.commit()
    return {
        "success": True,
        "cash": cash,
        "achievements_unlocked": unlocked,
        **funding_payload(stats),  # "raised" = number of rounds raised so far
        "raised_round": rnd["id"],  # the round just raised (separate key: "raised" is the count)
    }
