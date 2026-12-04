"""Session tokens, CrazyGames token verification and rate-limit keys."""
import hashlib
import logging
import os
import secrets
import time
from datetime import datetime, timedelta, timezone

import httpx
import jwt
from fastapi import Request

logger = logging.getLogger(__name__)

JWT_SECRET = os.environ.get("JWT_SECRET_KEY") or os.environ.get("JWT_SECRET")
JWT_ISSUER = "ryvenox-empire"
SESSION_TTL = timedelta(hours=12)

CRAZYGAMES_PUBLIC_KEY_URL = "https://sdk.crazygames.com/publicKey.json"
CRAZYGAMES_GAME_ID = os.environ.get("CRAZYGAMES_GAME_ID", "").strip()
_cg_key_cache: dict = {"key": None, "fetched_at": 0.0}
_CG_KEY_MAX_AGE = 3600

# Number of reverse proxies in front of the API (Render = 1).
TRUSTED_PROXY_HOPS = int(os.environ.get("TRUSTED_PROXY_HOPS", "1"))


# ------------------------------------------------------------ app sessions
def issue_session_token(user_id, platform: str) -> tuple[str, int]:
    if not JWT_SECRET:
        raise RuntimeError("JWT_SECRET_KEY is not configured")
    now = datetime.now(timezone.utc)
    exp = now + SESSION_TTL
    token = jwt.encode(
        {"sub": str(user_id), "plt": platform, "iss": JWT_ISSUER, "iat": now, "exp": exp},
        JWT_SECRET,
        algorithm="HS256",
    )
    return token, int(SESSION_TTL.total_seconds())


def decode_session_token(token: str) -> dict | None:
    """Return claims for one of our own session tokens, else None."""
    if not JWT_SECRET:
        return None
    try:
        header = jwt.get_unverified_header(token)
        if header.get("alg") != "HS256":
            return None  # Supabase tokens and others: not ours
        return jwt.decode(
            token, JWT_SECRET, algorithms=["HS256"], issuer=JWT_ISSUER,
            options={"require": ["exp", "sub", "iss"]},
        )
    except jwt.PyJWTError:
        return None


# ------------------------------------------------------------ guests
def new_guest_secret() -> str:
    return secrets.token_urlsafe(32)


def hash_secret(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


# ------------------------------------------------------------ CrazyGames
async def _crazygames_public_key(force: bool = False) -> str:
    fresh = time.time() - _cg_key_cache["fetched_at"] < _CG_KEY_MAX_AGE
    if _cg_key_cache["key"] and fresh and not force:
        return _cg_key_cache["key"]
    async with httpx.AsyncClient(timeout=5) as client:
        resp = await client.get(CRAZYGAMES_PUBLIC_KEY_URL)
        resp.raise_for_status()
        key = resp.json()["publicKey"]
    _cg_key_cache.update(key=key, fetched_at=time.time())
    return key


class CrazyGamesTokenError(Exception):
    pass


async def verify_crazygames_token(token: str) -> dict:
    """Verify a CrazyGames user token (RS256). Re-fetches the key once on failure,
    as recommended by CrazyGames since the key may rotate."""
    if not token or len(token) > 4096:
        raise CrazyGamesTokenError("missing token")
    payload = None
    for attempt in (False, True):
        try:
            key = await _crazygames_public_key(force=attempt)
            payload = jwt.decode(
                token, key, algorithms=["RS256"], options={"require": ["exp", "userId"]}
            )
            break
        except (jwt.PyJWTError, httpx.HTTPError, KeyError, ValueError) as e:
            if attempt:
                raise CrazyGamesTokenError(str(e)) from e
    game_id = str(payload.get("gameId"))
    if CRAZYGAMES_GAME_ID and game_id != CRAZYGAMES_GAME_ID:
        # the signature is already verified: the gameId shown here is genuine
        raise CrazyGamesTokenError(
            f"token issued for another game (token gameId={game_id!r}, CRAZYGAMES_GAME_ID={CRAZYGAMES_GAME_ID!r})"
        )
    if not CRAZYGAMES_GAME_ID and not _game_id_hint_logged:
        _game_id_hint_logged.append(game_id)
        logging.getLogger(__name__).info(
            "CrazyGames login for gameId=%r: set CRAZYGAMES_GAME_ID to this value to accept only this game", game_id
        )
    return payload


_game_id_hint_logged: list = []  # log the hint once per process


# ------------------------------------------------------------ rate limiting
def client_ip(request: Request) -> str:
    """Real client IP behind TRUSTED_PROXY_HOPS proxies (rightmost entries are
    appended by our own proxies; leftmost ones can be forged by the client)."""
    xff = request.headers.get("x-forwarded-for", "")
    parts = [p.strip() for p in xff.split(",") if p.strip()]
    if parts and TRUSTED_PROXY_HOPS > 0:
        return parts[-min(TRUSTED_PROXY_HOPS, len(parts))]
    return request.client.host if request.client else "unknown"


def rate_limit_key(request: Request) -> str:
    """Per-player key when authenticated, per-IP otherwise. Players behind the
    same IP (school, office, mobile carrier) no longer share one quota."""
    auth = request.headers.get("authorization", "")
    if auth.startswith("Bearer ") and len(auth) > 20:
        return "tok:" + hashlib.sha256(auth[7:].encode()).hexdigest()[:24]
    return "ip:" + client_ip(request)
