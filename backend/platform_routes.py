"""Sessions for players who do not use a Supabase email account:
CrazyGames accounts (auto-login through the CrazyGames SDK) and guests."""
import logging
import secrets
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from sqlalchemy import delete, func, update

from database import get_db
from dependencies import get_current_user, sanitize_username, unique_username
from rate_limits import ip_key, limiter
from models import BaseBuilding, BaseStats, PlayerAchievement, PlayerAcquisition, PlayerCampaign, PlayerStats, PlayerUpgrade, User
from security import (
    CrazyGamesTokenError,
    hash_secret,
    issue_session_token,
    new_guest_secret,
    verify_crazygames_token,
)

logger = logging.getLogger(__name__)
platform_router = APIRouter(prefix="/platform", tags=["platform"])


class GuestSessionRequest(BaseModel):
    guest_token: str | None = Field(default=None, max_length=200)


class LinkGuestRequest(BaseModel):
    guest_token: str = Field(min_length=10, max_length=200)


class CrazyGamesSessionRequest(BaseModel):
    cg_token: str = Field(min_length=10, max_length=4096)
    guest_token: str | None = Field(default=None, max_length=200)


def public_user(user: User) -> dict:
    return {
        "id": str(user.id),
        "username": user.username,
        "avatar_url": user.avatar_url,
        "platform": user.platform or "web",
        "is_guest": bool(user.is_guest),
    }


def session_response(user: User, guest_token: str | None = None) -> dict:
    token, expires_in = issue_session_token(user.id, user.platform or "guest")
    body = {"token": token, "expires_in": expires_in, "user": public_user(user)}
    if guest_token:
        body["guest_token"] = guest_token
    return body


async def _find_guest(db: AsyncSession, guest_token: str | None) -> User | None:
    if not guest_token:
        return None
    return (
        await db.execute(
            select(User).where(
                User.guest_token_hash == hash_secret(guest_token),
                User.is_guest.is_(True),
            )
        )
    ).scalar_one_or_none()


@platform_router.post("/guest")
# per IP: a whole class or office can share one address (school networks on
# CrazyGames), so this stays generous; each new guest is only one row
@limiter.limit("60/minute", key_func=ip_key)
async def guest_session(
    request: Request, data: GuestSessionRequest, db: AsyncSession = Depends(get_db)
):
    """Resume a guest (guest_token given) or create a new one."""
    existing = await _find_guest(db, data.guest_token)
    if existing:
        return session_response(existing)

    secret = new_guest_secret()
    user = User(
        id=uuid.uuid4(),
        email=None,
        username=await unique_username(db, f"Guest_{secrets.token_hex(3)}"),
        role="player",
        platform="guest",
        is_guest=True,
        guest_token_hash=hash_secret(secret),
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return session_response(user, guest_token=secret)


@platform_router.post("/crazygames")
@limiter.limit("120/minute", key_func=ip_key)
async def crazygames_session(
    request: Request, data: CrazyGamesSessionRequest, db: AsyncSession = Depends(get_db)
):
    """Log a CrazyGames player in, creating or linking the account on first visit.

    Follows the CrazyGames "full implementation": the CrazyGames userId (not the
    username) is the identifier; username and avatar are refreshed each launch;
    a guest who logs in keeps the progress made as a guest."""
    try:
        payload = await verify_crazygames_token(data.cg_token)
    except CrazyGamesTokenError as e:
        logger.info("Rejected CrazyGames token: %s", e)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid CrazyGames token")

    cg_user_id = str(payload["userId"])
    cg_username = sanitize_username(payload.get("username"), fallback="Player")
    avatar = (payload.get("profilePictureUrl") or None)
    avatar = avatar[:500] if avatar else None

    for _ in range(2):  # second pass handles a concurrent first login
        try:
            user = (
                await db.execute(select(User).where(User.crazygames_user_id == cg_user_id))
            ).scalar_one_or_none()

            if user:
                if not user.username.startswith(cg_username[:20]):
                    user.username = await unique_username(db, cg_username, exclude_user_id=user.id)
                user.avatar_url = avatar
                await db.commit()
                await db.refresh(user)
                return session_response(user)

            guest = await _find_guest(db, data.guest_token)
            if guest:
                # Keep the progress the player made as a guest.
                guest.crazygames_user_id = cg_user_id
                guest.is_guest = False
                guest.guest_token_hash = None
                guest.platform = "crazygames"
                guest.avatar_url = avatar
                guest.username = await unique_username(db, cg_username, exclude_user_id=guest.id)
                await db.commit()
                await db.refresh(guest)
                return session_response(guest)

            user = User(
                id=uuid.uuid4(),
                email=None,
                username=await unique_username(db, cg_username),
                role="player",
                platform="crazygames",
                is_guest=False,
                crazygames_user_id=cg_user_id,
                avatar_url=avatar,
            )
            db.add(user)
            await db.commit()
            await db.refresh(user)
            return session_response(user)
        except IntegrityError as e:
            await db.rollback()
            logger.warning("CrazyGames login conflict: %s", getattr(e, "orig", e))
    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Please retry")


# Progress tables keyed by user_id that move with a guest's progress.
_PROGRESS_TABLES = (PlayerStats, PlayerUpgrade, PlayerAchievement, PlayerAcquisition, PlayerCampaign, BaseBuilding, BaseStats)
FRESH_ACCOUNT_MAX_TOTAL = 1_000


@platform_router.post("/link-guest")
@limiter.limit("10/minute")
async def link_guest(
    request: Request,
    data: LinkGuestRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """playryvenox.com: a guest who creates an email account keeps their
    progress. Only allowed into a fresh account (never overwrites progress)."""
    if user.is_guest:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Already a guest account")
    guest = await _find_guest(db, data.guest_token)
    if not guest:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Guest not found")

    target_total = (
        await db.execute(
            select(func.coalesce(func.max(PlayerStats.total_users_generated), 0))
            .where(PlayerStats.user_id == user.id)
        )
    ).scalar() or 0
    if target_total > FRESH_ACCOUNT_MAX_TOTAL:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This account already has progress")

    # Lock both users' rows for the move.
    await db.execute(select(User.id).where(User.id.in_([user.id, guest.id])).with_for_update())
    for model in _PROGRESS_TABLES:
        await db.execute(delete(model).where(model.user_id == user.id))
        await db.execute(update(model).where(model.user_id == guest.id).values(user_id=user.id))
    await db.execute(delete(User).where(User.id == guest.id))
    await db.commit()
    return {"success": True}
