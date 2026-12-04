import asyncio
import hashlib
import logging
import os
import re
import time
import uuid

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from supabase import Client, create_client

from database import get_db
from models import User
from security import decode_session_token

logger = logging.getLogger(__name__)

SUPABASE_URL = os.environ.get("SUPABASE_URL")
SUPABASE_SERVICE_ROLE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")

if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
    raise ValueError("Missing Supabase config")

supabase: Client = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

# Supabase token -> (expires_at, id, email, metadata). Avoids one blocking
# network round-trip to Supabase on every single game request.
_SUPABASE_CACHE: dict[str, tuple[float, str, str, dict]] = {}
_SUPABASE_CACHE_TTL = 60
_SUPABASE_CACHE_MAX = 5000

USERNAME_MAX = 30


def sanitize_username(raw: str | None, fallback: str = "player") -> str:
    name = re.sub(r"[^a-zA-Z0-9_]", "_", raw or "")[:USERNAME_MAX].strip("_")
    return name if len(name) >= 3 else fallback


async def unique_username(db: AsyncSession, base: str, exclude_user_id=None) -> str:
    base = sanitize_username(base)
    candidate, suffix = base, 1
    while True:
        query = select(User.id).where(User.username == candidate)
        if exclude_user_id is not None:
            query = query.where(User.id != exclude_user_id)
        if (await db.execute(query)).scalar_one_or_none() is None:
            return candidate
        tail = f"_{suffix}"
        candidate = f"{base[:USERNAME_MAX - len(tail)]}{tail}"
        suffix += 1


def _unauthorized(detail: str = "Authentication required") -> HTTPException:
    return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=detail)


async def _supabase_identity(token: str) -> tuple[str, str, dict]:
    key = hashlib.sha256(token.encode()).hexdigest()
    now = time.time()
    cached = _SUPABASE_CACHE.get(key)
    if cached and cached[0] > now:
        return cached[1], cached[2], cached[3]
    try:
        response = await asyncio.to_thread(supabase.auth.get_user, token)
    except Exception:
        raise _unauthorized("Invalid authentication token")
    data = response.user if response else None
    if not data or not data.email:
        raise _unauthorized("Invalid authentication token")
    identity = (data.id, data.email.lower(), data.user_metadata or {})
    if len(_SUPABASE_CACHE) > _SUPABASE_CACHE_MAX:
        _SUPABASE_CACHE.clear()
    _SUPABASE_CACHE[key] = (now + _SUPABASE_CACHE_TTL, *identity)
    return identity


async def get_current_user(
    request: Request, db: AsyncSession = Depends(get_db)
) -> User:
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        raise _unauthorized()
    token = auth_header[7:].strip()
    if not token:
        raise _unauthorized()

    # 1) Our own session tokens (CrazyGames players and guests)
    claims = decode_session_token(token)
    if claims:
        try:
            user_id = uuid.UUID(claims["sub"])
        except ValueError:
            raise _unauthorized("Invalid authentication token")
        user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
        if not user:
            raise _unauthorized("Account no longer exists")
        return user

    # 2) Supabase email accounts (playryvenox.com)
    sb_id, email, metadata = await _supabase_identity(token)
    try:
        supabase_user_id = uuid.UUID(sb_id)
        user = (
            await db.execute(select(User).where(User.id == supabase_user_id))
        ).scalar_one_or_none()
        if user:
            if user.email != email:
                user.email = email
                await db.commit()
                await db.refresh(user)
            return user

        username = await unique_username(
            db, metadata.get("username") or email.split("@")[0]
        )
        user = User(
            id=supabase_user_id, email=email, username=username,
            role="player", platform="web", is_guest=False,
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)
        return user
    except HTTPException:
        raise
    except Exception:
        await db.rollback()
        logger.exception("User sync failed")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal server error during user sync",
        )
