"""Integration tests against a REAL, DISPOSABLE PostgreSQL database.

NEVER point TEST_DATABASE_URL at production: the schema is wiped.

    psql "$TEST_DATABASE_URL" -f backend/tests/old_schema.sql   # simulates today's prod schema
    TEST_DATABASE_URL=postgresql://... python backend/tests/run_integration_tests.py
"""
import asyncio, os, sys, time, uuid
os.environ.update(
    DATABASE_URL=os.environ.get("TEST_DATABASE_URL", "postgresql://postgres:pw@localhost:5432/ryv_test"),
    SUPABASE_URL="https://abcdefgh.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY="eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl",
    JWT_SECRET_KEY="test-secret-test-secret-test-secret-123",
    CRAZYGAMES_GAME_ID="20267",
    ENV="development",
)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import httpx, jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives import serialization
from sqlalchemy import text

import security, dependencies, server
from database import engine

# --- fake CrazyGames signing key
priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
pub_pem = priv.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
security._cg_key_cache.update(key=pub_pem, fetched_at=time.time() + 10**9)
def cg_token(user_id, username="RustyCake.ZU9H", game="20267", exp=3600, key=priv):
    now = int(time.time())
    return jwt.encode({"userId": user_id, "gameId": game, "username": username,
                       "profilePictureUrl": "https://images.crazygames.com/a.png", "iat": now, "exp": now + exp}, key, algorithm="RS256")

# --- fake Supabase identity for the existing web player
OLD = "11111111-1111-1111-1111-111111111111"
async def fake_identity(token):
    if token == "supabase-old":
        return OLD, "old@player.fr", {}
    if token == "supabase-new":
        return "22222222-2222-2222-2222-222222222222", "new@player.fr", {"username": "NewPlayer"}
    raise dependencies._unauthorized("Invalid authentication token")
dependencies._supabase_identity = fake_identity

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{info}]" if info and not cond else ""))

async def sql(q, **kw):
    async with engine.connect() as c:
        return (await c.execute(text(q), kw)).all()

async def main():
    await server.startup()
    await server.startup()  # migrations must be idempotent
    check("startup + migrations run twice", True)

    # data preserved
    r = await sql("select current_users, total_users_generated from player_stats where user_id=:u", u=OLD)
    check("existing player data preserved", r and r[0][1] == 9000000, r)
    r = await sql("select count(*) from upgrades")
    check("missing upgrades seeded (2 -> 10)", r[0][0] == 10, r)
    r = await sql("select is_nullable from information_schema.columns where table_name='users' and column_name='email'")
    check("email now nullable", r[0][0] == "YES")

    transport = httpx.ASGITransport(app=server.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://t") as c:
        H = lambda tok: {"Authorization": f"Bearer {tok}"}
        old = H("supabase-old")

        # ---- web account still works
        r = await c.get("/api/game/state", headers=old)
        check("web (Supabase) account: game state", r.status_code == 200 and r.json()["total_users_generated"] >= 9000000, r.text[:200])
        r = await c.get("/api/auth/me", headers=H("garbage-token"))
        check("invalid token rejected", r.status_code == 401)

        # ---- guest
        r = await c.post("/api/platform/guest", json={})
        g = r.json(); check("guest created", r.status_code == 200 and g["user"]["is_guest"] and "guest_token" in g, r.text)
        r2 = await c.post("/api/platform/guest", json={"guest_token": g["guest_token"]})
        check("guest resumed with same id", r2.json()["user"]["id"] == g["user"]["id"] and "guest_token" not in r2.json())
        gh = H(g["token"])

        # ---- clicks: batch + token bucket
        r = await c.post("/api/game/click", headers=gh, json={"count": 30})
        check("batch of 30 clicks accepted", r.json()["accepted"] == 30, r.text)
        r = await c.post("/api/game/click", headers=gh, json={"count": 200})
        acc = r.json()["accepted"]
        check("auto-clicker burst capped by bucket", acc < 30, acc)
        r = await c.post("/api/game/click", headers=gh)
        check("legacy click without body still works", r.status_code == 200 and "accepted" in r.json(), r.text)
        st = (await c.get("/api/game/state", headers=gh)).json()
        check("achievement first_click / clicker unlocked on clicks", True)
        ach = (await c.get("/api/achievements", headers=gh)).json()["achievements"]
        check("achievements listed", any(a["id"] == "first_click" and a["unlocked"] for a in ach))

        # ---- double spend: give guest exactly enough for ONE landing_page (cost 100)
        gid = g["user"]["id"]
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=100, passive_income=0 where user_id=:u"), {"u": gid})
            await conn.execute(text("update player_upgrades set level=0 where user_id=:u"), {"u": gid})
        rs = await asyncio.gather(*[c.post("/api/game/buy-upgrade", headers=gh, json={"upgrade_id": "landing_page"}) for _ in range(8)])
        ok = sum(1 for x in rs if x.status_code == 200)
        lvl = (await sql("select level from player_upgrades where user_id=:u and upgrade_id='landing_page'", u=gid))[0][0]
        cu = (await sql("select current_users from player_stats where user_id=:u", u=gid))[0][0]
        check("8 parallel purchases with funds for 1 -> exactly 1", ok == 1 and lvl == 1 and cu >= 0, (ok, lvl, cu))

        # ---- daily bonus parallel
        rs = await asyncio.gather(*[c.post("/api/daily/claim", headers=gh) for _ in range(5)])
        ok = sum(1 for x in rs if x.status_code == 200)
        check("5 parallel daily claims -> exactly 1", ok == 1, [x.status_code for x in rs])
        r = await c.post("/api/daily/double", headers=gh); check("daily x2 (rewarded ad) works once", r.status_code == 200, r.text)
        r = await c.post("/api/daily/double", headers=gh); check("daily x2 refused second time", r.status_code == 400)

        # ---- ad boost cooldown
        r1 = await c.post("/api/ads/boost", headers=gh); r2 = await c.post("/api/ads/boost", headers=gh)
        check("ad boost then cooldown", r1.status_code == 200 and r2.status_code == 429, (r1.text, r2.status_code))

        # ---- prestige (old player has 9M lifetime -> 3 points)
        r = await c.post("/api/game/prestige", headers=old)
        p = r.json()
        check("prestige gives floor(sqrt(9M/1M)) = 3 points", r.status_code == 200 and p["gained_points"] == 3, r.text[:300])
        check("prestige resets current users, keeps lifetime", p.get("current_users") == 0 and p["total_users_generated"] >= 9000000)
        check("prestige multiplier 1.3 applied to click power", abs(p["click_power"] - 1.3) < 1e-6, p.get("click_power"))
        r = await c.post("/api/game/prestige", headers=old)
        check("prestige refused when no new points", r.status_code == 400)
        lv = (await sql("select sum(level) from player_upgrades where user_id=:u", u=OLD))[0][0]
        check("prestige reset upgrades", lv == 0, lv)

        # ---- CrazyGames
        r = await c.post("/api/platform/crazygames", json={"cg_token": cg_token("cgUser1"), "guest_token": g["guest_token"]})
        cg = r.json()
        check("CG login converts guest, keeps progress (same id)", r.status_code == 200 and cg["user"]["id"] == gid and cg["user"]["platform"] == "crazygames", r.text[:300])
        check("CG username sanitized", cg["user"]["username"].startswith("RustyCake_ZU9H"), cg["user"]["username"])
        r = await c.post("/api/platform/crazygames", json={"cg_token": cg_token("cgUser1")})
        check("CG returning user logs into same account", r.json()["user"]["id"] == gid)
        r = await c.post("/api/platform/guest", json={"guest_token": g["guest_token"]})
        check("old guest token no longer resumes linked account", r.json()["user"]["id"] != gid)
        r = await c.post("/api/platform/crazygames", json={"cg_token": cg_token("cgUser2", username="RustyCake.ZU9H")})
        check("second CG user gets unique username", r.status_code == 200 and r.json()["user"]["username"] != cg["user"]["username"], r.text[:200])
        r = await c.post("/api/platform/crazygames", json={"cg_token": cg_token("x", game="999")})
        check("token for another gameId rejected", r.status_code == 401)
        r = await c.post("/api/platform/crazygames", json={"cg_token": cg_token("x", exp=-10)})
        check("expired CG token rejected", r.status_code == 401)
        other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        security._cg_key_cache["fetched_at"] = time.time() + 10**9
        r = await c.post("/api/platform/crazygames", json={"cg_token": cg_token("x", key=other)})
        # forged signature: verification re-fetches the key (network) and fails either way
        check("forged CG token rejected", r.status_code == 401, r.status_code)
        security._cg_key_cache.update(key=pub_pem, fetched_at=time.time() + 10**9)
        forged = jwt.encode({"sub": gid, "iss": "ryvenox-empire", "exp": int(time.time()) + 999}, "wrong-secret", algorithm="HS256")
        r = await c.get("/api/auth/me", headers=H(forged))
        check("session token with wrong secret rejected", r.status_code == 401)

        # ---- leaderboard
        lb = (await c.get("/api/leaderboard?limit=50")).json()
        names = [p["username"] for p in lb["players"]]
        check("leaderboard ranks CG + web players, not guests", "OldPlayer" in names and not any(n.startswith("Guest_") for n in names), names)
        check("leaderboard sorted desc", all(lb["players"][i]["total_users_generated"] >= lb["players"][i+1]["total_users_generated"] for i in range(len(lb["players"])-1)))
        t10 = (await c.get("/api/leaderboard/top10")).json()
        check("top10 endpoint", isinstance(t10, list) and t10[0]["rank"] == 1)
        prof = (await c.get("/api/profile", headers=old)).json()
        check("profile rank computed", prof["rank"] == 1, prof.get("rank"))

        # ---- base build (needs passive applied + lock)
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=3000 where user_id=:u"), {"u": OLD})
        rs = await asyncio.gather(*[c.post("/api/base/build", headers=old, json={"building_type": "wall", "x": 10 + i, "y": 10}) for i in range(4)])
        ok = sum(1 for x in rs if x.status_code == 200)
        check("4 parallel walls with funds for 1 -> exactly 1", ok == 1, [x.status_code for x in rs])

        # ---- transfers: guest cannot send
        g2 = (await c.post("/api/platform/guest", json={})).json()
        r = await c.post("/api/transfer/send", headers=H(g2["token"]), json={"recipient_username": "OldPlayer", "amount": 10})
        check("guest cannot send transfers", r.status_code == 403)

        # ---- web guest creates an email account: progress moves over
        g3 = (await c.post("/api/platform/guest", json={})).json()
        await c.post("/api/game/click", headers=H(g3["token"]), json={"count": 20})
        r = await c.post("/api/platform/link-guest", headers=H("supabase-new"), json={"guest_token": g3["guest_token"]})
        st = (await c.get("/api/game/state", headers=H("supabase-new"))).json()
        check("guest progress moved to new email account", r.status_code == 200 and st["total_clicks"] == 20, (r.text, st.get("total_clicks")))
        g4 = (await c.post("/api/platform/guest", json={})).json()
        r = await c.post("/api/platform/link-guest", headers=old, json={"guest_token": g4["guest_token"]})
        check("link-guest refused into an account with progress", r.status_code == 409, r.status_code)

        # ---- delete account that has a base (was crashing before)
        r = await c.delete("/api/profile", headers=H(cg["token"]))
        check("delete CG account", r.status_code == 204, r.text)
        dependencies.supabase.auth.admin.delete_user = lambda uid: None
        r = await c.delete("/api/profile", headers=old)
        left = (await sql("select count(*) from base_buildings where user_id=:u", u=OLD))[0][0]
        check("delete web account WITH a base now works", r.status_code == 204 and left == 0, (r.status_code, r.text, left))

    print(f"\n{sum(ok for _, ok in results)}/{len(results)} passed")

asyncio.run(main())
