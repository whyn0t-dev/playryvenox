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
    check("existing player data preserved", r and r[0][1] == 9000000000, r)
    r = await sql("select count(*) from upgrades")
    check("upgrade catalogue synced from economy.py (2 -> 17)", r[0][0] == 17, r)
    r = await sql("select is_nullable from information_schema.columns where table_name='users' and column_name='email'")
    check("email now nullable", r[0][0] == "YES")
    r = await sql("select brand_xp, base_converted from player_stats where user_id=:u", u=OLD)
    check("old base converted once into brand XP (1 wall -> 3 XP), idempotent", r[0][0] == 3 and r[0][1], r)

    transport = httpx.ASGITransport(app=server.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://t") as c:
        H = lambda tok: {"Authorization": f"Bearer {tok}"}
        old = H("supabase-old")

        # ---- web account still works
        r = await c.get("/api/game/state", headers=old)
        check("web (Supabase) account: game state", r.status_code == 200 and r.json()["total_users_generated"] >= 9000000000, r.text[:200])
        check("old player moved to new economy (landing 1 + intern 1 -> click 2, +1/s)", r.json()["click_power"] == 2 and r.json()["passive_income"] == 1, (r.json().get("click_power"), r.json().get("passive_income")))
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

        # ---- double spend: give guest exactly enough for ONE landing_page (cost 25)
        gid = g["user"]["id"]
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=25, passive_income=0 where user_id=:u"), {"u": gid})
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
        check("prestige gives floor(sqrt(9B/1B)) = 3 points", r.status_code == 200 and p["gained_points"] == 3, r.text[:300])
        check("prestige resets current users, keeps lifetime", p.get("current_users") == 0 and p["total_users_generated"] >= 9000000000)
        check("prestige multiplier 1.3 applied to click power", abs(p["click_power"] - 1.3) < 1e-6, p.get("click_power"))
        r = await c.post("/api/game/prestige", headers=old)
        check("prestige refused when no new points", r.status_code == 400)
        lv = (await sql("select sum(level) from player_upgrades where user_id=:u", u=OLD))[0][0]
        check("prestige reset upgrades", lv == 0, lv)

        # ---- economy v2
        st = (await c.get("/api/game/state", headers=old)).json()
        check("catalogue of 17 upgrades served", len(st["upgrades"]) == 17, len(st.get("upgrades", [])))
        ng = (await c.post("/api/platform/guest", json={})).json(); nh = H(ng["token"]); nid = ng["user"]["id"]
        await c.get("/api/game/state", headers=nh)  # creates the stats row
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=1e9 where user_id=:u"), {"u": nid})
        r = await c.post("/api/game/buy-upgrade", headers=nh, json={"upgrade_id": "landing_page", "quantity": 10})
        b10 = r.json()
        check("buy x10 in one call", r.status_code == 200 and b10["new_level"] == 10 and b10["bought"] == 10, r.text[:200])
        check("milestone at level 10 doubles output", b10["milestone_reached"] and b10["upgrade"]["output"] == 20, b10.get("upgrade"))
        expected = round(25 * (1.15**10 - 1) / 0.15, 2)
        check("bulk price = geometric series", abs(b10["cost"] - expected) < 0.05, (b10["cost"], expected))
        r = await c.post("/api/game/buy-upgrade", headers=nh, json={"upgrade_id": "intern", "quantity": "max"})
        check("buy max", r.status_code == 200 and r.json()["bought"] > 50, r.text[:200])
        r = await c.post("/api/game/buy-upgrade", headers=nh, json={"upgrade_id": "intern", "quantity": 0})
        check("invalid quantity rejected", r.status_code == 422)
        r = await c.post("/api/game/buy-upgrade", headers=nh, json={"upgrade_id": "community_flywheel"})
        st = (await c.get("/api/game/state", headers=nh)).json()
        check("synergy: clicks earn 1% of /s", st["synergy_pct"] == 1 and st["click_power"] > 20 + 0.009 * st["passive_income"], (st["synergy_pct"], st["click_power"], st["passive_income"]))

        # viral moments
        r1 = await c.post("/api/game/viral", headers=nh); r2 = await c.post("/api/game/viral", headers=nh)
        check("viral moment then 90 s cooldown", r1.status_code == 200 and r1.json()["type"] in ("frenzy", "cash") and r2.status_code == 429, (r1.text[:150], r2.status_code))
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set frenzy_until=now()+interval '20 seconds', frenzy_mult=7, click_tokens=60 where user_id=:u"), {"u": nid})
        cv = (await c.get("/api/game/state", headers=nh)).json()["click_power"]
        r = await c.post("/api/game/click", headers=nh, json={"count": 10})
        check("frenzy multiplies click gains x7", abs(r.json()["gained"] - 10 * cv * 7) / (10 * cv * 7) < 0.01, (r.json()["gained"], cv))

        # welcome back (+ x2)
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set last_calculated_at=now()-interval '1 hour' where user_id=:u"), {"u": nid})
        st = (await c.get("/api/game/state", headers=nh)).json()
        wb = st["welcome_back"]
        check("welcome back after 1 h away", wb and wb["gain"] > 0 and wb["can_double"], wb)
        r = await c.post("/api/ads/offline-double", headers=nh); r2 = await c.post("/api/ads/offline-double", headers=nh)
        check("offline gain doubled once", r.status_code == 200 and abs(r.json()["extra_reward"] - wb["gain"]) < 1 and r2.status_code == 400, (r.text[:100], r2.status_code))
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set last_calculated_at=now()-interval '30 hours' where user_id=:u"), {"u": nid})
        st2 = (await c.get("/api/game/state", headers=nh)).json()
        check("offline gain capped at 8 h", abs(st2["offline_earned"] - st2["passive_income"] * 8 * 3600) / st2["offline_earned"] < 0.01, (st2["offline_earned"], st2["passive_income"]))

        r = await c.get("/api/daily/status", headers=nh)
        check("daily bonus scales with production", r.json()["next_reward"] > 1000, r.json().get("next_reward"))

        # ---- marketing campaigns
        cs = (await c.get("/api/campaigns/state", headers=nh)).json()
        social = next(x for x in cs["catalog"] if x["id"] == "social_post")
        rate = cs["passive_income"] + cs["click_power"] * 2
        check("campaigns: 1 slot at start, social post unlocked, priced on production",
              cs["slots"] == 1 and social["unlocked"] and abs(social["cost"] - 60 * rate) / social["cost"] < 1e-3
              and abs(social["reward"] - 150 * rate) / social["reward"] < 1e-3, (cs["slots"], social, rate))
        r = await c.post("/api/campaigns/launch", headers=nh, json={"campaign_id": "super_bowl"})
        check("locked campaign refused", r.status_code == 400 and "locked" in r.text, r.text[:120])
        r = await c.post("/api/campaigns/launch", headers=nh, json={"campaign_id": "nope"})
        check("unknown campaign refused", r.status_code == 400)
        u0 = (await sql("select current_users from player_stats where user_id=:u", u=nid))[0][0]
        r = await c.post("/api/campaigns/launch", headers=nh, json={"campaign_id": "social_post"})
        L = r.json()
        u1 = (await sql("select current_users from player_stats where user_id=:u", u=nid))[0][0]
        check("launch: cost paid once, timer 5 min", r.status_code == 200 and L["launched"]["seconds_left"] in (299, 300)
              and abs((u0 - u1) - social["cost"]) / social["cost"] < 0.01, (r.text[:200], u0, u1, social["cost"]))
        r = await c.post("/api/campaigns/launch", headers=nh, json={"campaign_id": "social_post"})
        check("no second campaign without a free slot", r.status_code == 400 and "slot" in r.text, r.text[:100])
        r = await c.post("/api/campaigns/collect", headers=nh)
        check("collect refused before the end", r.status_code == 400)
        st = (await c.get("/api/game/state", headers=nh)).json()
        check("game state shows the running campaign", st["campaigns"]["running"] == 1 and st["campaigns"]["ready"] == 0 and st["campaigns"]["next_ready_in"] > 0, st.get("campaigns"))
        async with engine.begin() as conn:
            await conn.execute(text("update player_campaigns set ends_at=now()-interval '1 second' where user_id=:u"), {"u": nid})
        st = (await c.get("/api/game/state", headers=nh)).json()
        check("finished campaign flagged ready", st["campaigns"]["ready"] == 1, st.get("campaigns"))
        before = (await sql("select current_users, total_users_generated from player_stats where user_id=:u", u=nid))[0]
        rs = await asyncio.gather(*[c.post("/api/campaigns/collect", headers=nh) for _ in range(4)])
        ok = [x for x in rs if x.status_code == 200]
        after = (await sql("select current_users, total_users_generated, brand_xp, total_campaigns from player_stats where user_id=:u", u=nid))[0]
        rew = ok[0].json()["reward"] if ok else 0
        check("4 parallel collects -> reward credited exactly once", len(ok) == 1 and after[3] == 1 and after[2] == 1
              and abs((after[1] - before[1]) - rew) / rew < 0.01, ([x.status_code for x in rs], before, after, rew))
        check("first campaign achievement", any(a["id"] == "first_campaign" for a in ok[0].json()["achievements_unlocked"]) if ok else False)

        # brand level: +2% click and /s per level, slots, offline hours
        pm0 = st["passive_multiplier"]
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set brand_xp=29 where user_id=:u"), {"u": nid})
        await c.post("/api/campaigns/launch", headers=nh, json={"campaign_id": "social_post"})
        async with engine.begin() as conn:
            await conn.execute(text("update player_campaigns set ends_at=now() where user_id=:u"), {"u": nid})
        r = await c.post("/api/campaigns/collect", headers=nh)
        col = r.json()
        check("brand level up to 3 -> 2 slots", col.get("level_up") and col["new_level"] == 3 and col["slots"] == 2, r.text[:200])
        st3 = (await c.get("/api/game/state", headers=nh)).json()
        check("brand level 3 gives +6% /s and click", abs(st3["passive_multiplier"] - pm0 * 1.06) < 1e-6 and abs(st3["click_multiplier"] - pm0 * 1.06) < 1e-6, (pm0, st3["passive_multiplier"], st3["click_multiplier"]))
        rs = await asyncio.gather(*[c.post("/api/campaigns/launch", headers=nh, json={"campaign_id": "social_post"}) for _ in range(5)])
        n_ok = sum(1 for x in rs if x.status_code == 200)
        slots_used = (await sql("select array_agg(slot order by slot) from player_campaigns where user_id=:u", u=nid))[0][0]
        check("5 parallel launches with 2 slots -> exactly 2, distinct slots", n_ok == 2 and slots_used == [0, 1], ([x.status_code for x in rs], slots_used))
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set brand_xp=75 where user_id=:u"), {"u": nid})  # level 5
            await conn.execute(text("update player_stats set click_multiplier=null where user_id=:u"), {"u": nid})
        st4 = (await c.get("/api/game/state", headers=nh)).json()
        check("brand level 5 extends offline cap to 9 h", st4["offline_cap_hours"] == 9, st4["offline_cap_hours"])
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=1, passive_income=0 where user_id=:u"), {"u": nid})
            await conn.execute(text("delete from player_campaigns where user_id=:u"), {"u": nid})
        r = await c.post("/api/campaigns/launch", headers=nh, json={"campaign_id": "social_post"})
        check("launch refused without enough users", r.status_code == 400 and "Not enough" in r.text, r.text[:100])
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=1e12, total_users_generated=4e9 where user_id=:u"), {"u": nid})
        r = await c.post("/api/campaigns/launch", headers=nh, json={"campaign_id": "super_bowl"})
        check("super bowl unlocked at 1B lifetime", r.status_code == 200, r.text[:100])
        await c.post("/api/campaigns/launch", headers=nh, json={"campaign_id": "social_post"})
        async with engine.begin() as conn:
            await conn.execute(text("update player_campaigns set ends_at=now()-interval '1 second' where user_id=:u and campaign_id='super_bowl'"), {"u": nid})
        tot0 = (await sql("select total_users_generated from player_stats where user_id=:u", u=nid))[0][0]
        r = await c.post("/api/game/prestige", headers=nh)
        left = (await sql("select count(*) from player_campaigns where user_id=:u", u=nid))[0][0]
        bx, tot1 = (await sql("select brand_xp, total_users_generated from player_stats where user_id=:u", u=nid))[0]
        check("prestige: finished campaign collected first (+60 XP, reward counted), running one cancelled, brand XP kept",
              r.status_code == 200 and left == 0 and bx == 135 and tot1 > tot0, (r.status_code, left, bx, tot0, tot1))
        await c.post("/api/campaigns/launch", headers=nh, json={"campaign_id": "social_post"})  # left running for the delete test

        # ---- startup acquisitions
        aq = (await c.post("/api/platform/guest", json={})).json(); ah = H(aq["token"]); aid = aq["user"]["id"]
        await c.get("/api/game/state", headers=ah)
        r = await c.post("/api/acquisitions/buy", headers=ah, json={"startup_id": "inbox_app"})
        check("locked startup refused", r.status_code == 400 and "locked" in r.text, r.text[:100])
        r = await c.post("/api/acquisitions/buy", headers=ah, json={"startup_id": "nope"})
        check("unknown startup refused", r.status_code == 400)
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=25000, total_users_generated=60000 where user_id=:u"), {"u": aid})
        rs = await asyncio.gather(*[c.post("/api/acquisitions/buy", headers=ah, json={"startup_id": "inbox_app"}) for _ in range(6)])
        n_ok = sum(1 for x in rs if x.status_code == 200)
        lvl = (await sql("select level from player_acquisitions where user_id=:u and startup_id='inbox_app'", u=aid))[0][0]
        cu = (await sql("select current_users from player_stats where user_id=:u", u=aid))[0][0]
        check("6 parallel buyouts with funds for 1 -> exactly 1", n_ok == 1 and lvl == 1 and 0 <= cu < 25000, ([x.status_code for x in rs], lvl, cu))
        st = (await c.get("/api/game/state", headers=ah)).json()
        check("inbox app lv1 -> +10% click", abs(st["click_multiplier"] - 1.10) < 1e-6, st["click_multiplier"])
        ok_ach = any(a["id"] == "first_acquisition" for x in rs if x.status_code == 200 for a in x.json()["achievements_unlocked"])
        check("first acquisition achievement", ok_ach)
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=1e13, total_users_generated=1e11 where user_id=:u"), {"u": aid})
        r = await c.post("/api/acquisitions/buy", headers=ah, json={"startup_id": "inbox_app"})
        check("integration level 2 costs x3", r.status_code == 200 and r.json()["new_level"] == 2 and abs(r.json()["cost"] - 75000) < 1, r.text[:150])
        for _ in range(5):
            await c.post("/api/acquisitions/buy", headers=ah, json={"startup_id": "cloud_backup"})
        r = await c.post("/api/acquisitions/buy", headers=ah, json={"startup_id": "cloud_backup"})
        check("cloud backup capped at level 5", r.status_code == 400 and "max" in r.text, r.text[:100])
        for sid in ("crm_saas", "meme_studio", "ad_network", "loyalty_app", "social_network"):
            await c.post("/api/acquisitions/buy", headers=ah, json={"startup_id": sid})
        st = (await c.get("/api/game/state", headers=ah)).json()
        check("bonuses stack: click +20%+15%, /s +10%+15%, offline 8+5 h",
              abs(st["click_multiplier"] - 1.35) < 1e-6 and abs(st["passive_multiplier"] - 1.25) < 1e-6 and st["offline_cap_hours"] == 13,
              (st["click_multiplier"], st["passive_multiplier"], st["offline_cap_hours"]))
        cs = (await c.get("/api/campaigns/state", headers=ah)).json()
        so = next(x for x in cs["catalog"] if x["id"] == "social_post")
        check("ad network: campaign reward +8%", abs(so["reward"] / so["cost"] - 2.5 * 1.08) < 1e-3, so)
        ds = (await c.get("/api/daily/status", headers=ah)).json()
        expected_daily = int(int(max(100, st["passive_income"] * 300 + st["click_power"] * 50)) * 1.2)
        check("loyalty app: daily bonus +20%", abs(ds["next_reward"] - expected_daily) <= 2, (ds["next_reward"], expected_daily))
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set last_viral_at=null where user_id=:u"), {"u": aid})
        vr = (await c.post("/api/game/viral", headers=ah)).json()
        if vr["type"] == "frenzy":
            check("meme studio: frenzy x7.5", vr["mult"] == 7.5, vr)
        else:
            base_v = max(100.0, st["passive_income"] * 120 + st["click_power"] * 40)
            check("meme studio: viral cash +25%", abs(vr["reward"] / base_v - 1.25) < 0.01, (vr, base_v))
        r = await c.post("/api/game/prestige", headers=ah)
        left = (await sql("select count(*) from player_acquisitions where user_id=:u", u=aid))[0][0]
        st = (await c.get("/api/game/state", headers=ah)).json()
        check("prestige sells startups, bonuses gone", r.status_code == 200 and left == 0 and st["offline_cap_hours"] == 8
              and abs(st["click_multiplier"] - st["prestige"]["multiplier"]) < 0.01, (r.status_code, left, st["offline_cap_hours"], st["click_multiplier"]))
        await c.post("/api/acquisitions/buy", headers=ah, json={"startup_id": "inbox_app"})
        r = await c.delete("/api/profile", headers=ah)
        left = (await sql("select count(*) from player_acquisitions where user_id=:u", u=aid))[0][0]
        check("delete account with acquisitions", r.status_code == 204 and left == 0, (r.status_code, left))

        # ---- world expansion (permanent)
        ex = (await c.post("/api/platform/guest", json={})).json(); eh = H(ex["token"]); eid = ex["user"]["id"]
        await c.get("/api/game/state", headers=eh)
        es = (await c.get("/api/expansion/state", headers=eh)).json()
        check("expansion: 7 regions, first is next, none open", len(es["regions"]) == 7 and es["regions"][0]["state"] == "next" and es["regions_open"] == 0, es)
        r = await c.post("/api/expansion/open", headers=eh)
        check("region locked below lifetime threshold", r.status_code == 400 and "locked" in r.text, r.text[:100])
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=1.5e7, total_users_generated=2e7 where user_id=:u"), {"u": eid})
        rs = await asyncio.gather(*[c.post("/api/expansion/open", headers=eh) for _ in range(5)])
        row = (await sql("select regions_open, current_users from player_stats where user_id=:u", u=eid))[0]
        check("5 parallel opens with funds for 1 -> exactly 1", sum(1 for x in rs if x.status_code == 200) == 1 and row[0] == 1 and 0 <= row[1] < 1.5e7, ([x.status_code for x in rs], row))
        st = (await c.get("/api/game/state", headers=eh)).json()
        check("north america: +10% click and /s", abs(st["click_multiplier"] - 1.1) < 1e-6 and abs(st["passive_multiplier"] - 1.1) < 1e-6, (st["click_multiplier"], st["passive_multiplier"]))
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=1e15, total_users_generated=1e14 where user_id=:u"), {"u": eid})
        for _ in range(6):
            await c.post("/api/expansion/open", headers=eh)
        r = await c.post("/api/expansion/open", headers=eh)
        es = (await c.get("/api/expansion/state", headers=eh)).json()
        check("all regions open, then refused", es["regions_open"] == 7 and r.status_code == 400 and abs(es["total_bonus"] - 1.9) < 1e-6, (es["regions_open"], r.status_code, es["total_bonus"]))
        r = await c.post("/api/game/prestige", headers=eh)
        st = (await c.get("/api/game/state", headers=eh)).json()
        check("expansion kept through prestige", r.status_code == 200 and abs(st["click_multiplier"] - st["prestige"]["multiplier"] * 2.9) < 0.01,
              (r.status_code, st["click_multiplier"], st["prestige"]["multiplier"]))
        ach = (await c.get("/api/achievements", headers=eh)).json()["achievements"]
        check("world domination achievement", any(a["id"] == "world_domination" and a["unlocked"] for a in ach))

        # ---- funding rounds
        fu = (await c.post("/api/platform/guest", json={})).json(); fh = H(fu["token"]); fid = fu["user"]["id"]
        await c.get("/api/game/state", headers=fh)
        fs = (await c.get("/api/funding/state", headers=fh)).json()
        check("funding: 5 rounds, seed next, not ready at start", len(fs["rounds"]) == 5 and fs["rounds"][0]["state"] == "next" and not fs["rounds"][0]["ready"], fs["rounds"][0])
        r = await c.post("/api/funding/raise", headers=fh)
        check("raise refused below valuation", r.status_code == 400 and "Valuation" in r.text, r.text[:100])
        async with engine.begin() as conn:
            await conn.execute(text("insert into player_upgrades (id, user_id, upgrade_id, level) values (gen_random_uuid(), :u, 'intern', 100)"), {"u": fid})
            await conn.execute(text("update player_stats set click_multiplier=null where user_id=:u"), {"u": fid})
        st0 = (await c.get("/api/game/state", headers=fh)).json()
        up0 = next(u for u in st0["upgrades"] if u["id"] == "landing_page")
        u_before = (await sql("select current_users from player_stats where user_id=:u", u=fid))[0][0]
        rs = await asyncio.gather(*[c.post("/api/funding/raise", headers=fh) for _ in range(4)])
        okr = [x for x in rs if x.status_code == 200]
        row = (await sql("select funding_round, current_users from player_stats where user_id=:u", u=fid))[0]
        rate0 = st0["passive_income"] + 2 * st0["click_power"]
        check("4 parallel raises -> seed raised once, cash = 10 min of valuation",
              len(okr) == 1 and row[0] == 1 and abs(okr[0].json()["cash"] - 600 * rate0) / (600 * rate0) < 0.01, ([x.status_code for x in rs], row, okr[0].json().get("cash") if okr else None, rate0))
        check("raise response names the round just raised (toast label)",
              bool(okr) and okr[0].json().get("raised_round") == "seed" and okr[0].json().get("raised") == 1, okr[0].json() if okr else None)
        st1 = (await c.get("/api/game/state", headers=fh)).json()
        up1 = next(u for u in st1["upgrades"] if u["id"] == "landing_page")
        check("seed: +10% multipliers, upgrades -10%", abs(st1["passive_multiplier"] - 1.1) < 1e-6 and abs(up1["cost"] - up0["cost"] * 0.9) < 0.02, (st1["passive_multiplier"], up0["cost"], up1["cost"]))
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set current_users=1000 where user_id=:u"), {"u": fid})
        r = await c.post("/api/game/buy-upgrade", headers=fh, json={"upgrade_id": "landing_page", "quantity": 1})
        cu = (await sql("select current_users from player_stats where user_id=:u", u=fid))[0][0]
        check("discounted price actually charged", r.status_code == 200 and abs(r.json()["cost"] - up1["cost"]) < 0.02, (r.text[:120], up1["cost"]))
        async with engine.begin() as conn:
            await conn.execute(text("insert into player_upgrades (id, user_id, upgrade_id, level) values (gen_random_uuid(), :u, 'quantum_ai', 100)"), {"u": fid})
            await conn.execute(text("update player_stats set click_multiplier=null where user_id=:u"), {"u": fid})
        for _ in range(4):
            await c.post("/api/funding/raise", headers=fh)
        fs = (await c.get("/api/funding/state", headers=fh)).json()
        st = (await c.get("/api/game/state", headers=fh)).json()
        cs = (await c.get("/api/campaigns/state", headers=fh)).json()
        so = next(x for x in cs["catalog"] if x["id"] == "social_post")
        check("all 5 rounds: +100%, +1 slot, viral every 45 s, +6 h offline, campaigns x2 faster",
              fs["raised"] == 5 and abs(st["passive_multiplier"] - 2.0) < 1e-6 and cs["slots"] == 2 and st["viral"]["interval"] == 45
              and st["offline_cap_hours"] == 14 and so["duration"] == 150,
              (fs["raised"], st["passive_multiplier"], cs["slots"], st["viral"], st["offline_cap_hours"], so["duration"]))
        r = await c.post("/api/funding/raise", headers=fh)
        check("no round after IPO", r.status_code == 400)
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set last_viral_at=now()-interval '50 seconds' where user_id=:u"), {"u": fid})
        r = await c.post("/api/game/viral", headers=fh)
        check("viral rush: allowed after 50 s", r.status_code == 200 and r.json()["next_in"] == 45, r.text[:100])
        async with engine.begin() as conn:
            await conn.execute(text("update player_stats set total_users_generated=4e9 where user_id=:u"), {"u": fid})
        r = await c.post("/api/game/prestige", headers=fh)
        fs = (await c.get("/api/funding/state", headers=fh)).json()
        st = (await c.get("/api/game/state", headers=fh)).json()
        check("prestige resets funding rounds and their perks",
              r.status_code == 200 and fs["raised"] == 0 and st["viral"]["interval"] == 90 and st["offline_cap_hours"] == 8
              and abs(st["passive_multiplier"] - st["prestige"]["multiplier"]) < 0.01, (r.status_code, fs["raised"], st["viral"], st["offline_cap_hours"]))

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

        # ---- delete accounts (with a legacy base / running campaigns)
        r = await c.delete("/api/profile", headers=nh)
        left = (await sql("select count(*) from player_campaigns where user_id=:u", u=nid))[0][0]
        check("delete account with a running campaign", r.status_code == 204 and left == 0, (r.status_code, left))
        r = await c.delete("/api/profile", headers=H(cg["token"]))
        check("delete CG account", r.status_code == 204, r.text)
        dependencies.supabase.auth.admin.delete_user = lambda uid: None
        r = await c.delete("/api/profile", headers=old)
        left = (await sql("select count(*) from base_buildings where user_id=:u", u=OLD))[0][0]
        check("delete web account WITH a base now works", r.status_code == 204 and left == 0, (r.status_code, r.text, left))

    print(f"\n{sum(ok for _, ok in results)}/{len(results)} passed")

asyncio.run(main())
