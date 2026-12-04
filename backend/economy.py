"""Game economy — single source of truth (balanced with tools/economy_sim.py).

Pacing targets (greedy player, 5 clicks/s, measured by simulation):
  first purchase < 30 s · 1M users ≈ 5 min · first prestige (1B) ≈ 50 min
  a purchase every few seconds early, ~2 min after 3 h, ~4 min after 10 h,
  every tier unlocked progressively over ~10 h of active play.

Every 25-ish levels an upgrade's output doubles (milestones), the classic idle
"next goal" hook. Upgrade ids of the original game are kept so existing
players keep their levels.
"""
import math

COST_GROWTH = 1.15
MILESTONES = (10, 25, 50, 100, 150, 200, 300, 400, 500)

# Prestige: first point at 1B lifetime users, then sqrt growth.
PRESTIGE_MIN_TOTAL = 1_000_000_000
PRESTIGE_BONUS_PER_POINT = 0.10

# type: click (+N per click) · passive (+N/s) · synergy (clicks also earn N% of /s)
UPGRADES = [
    {"id": "landing_page", "name": "Landing Page", "type": "click", "effect": 1, "base_cost": 25},
    {"id": "email_capture", "name": "Email Capture", "type": "click", "effect": 5, "base_cost": 500},
    {"id": "growth_copywriting", "name": "Growth Copywriting", "type": "click", "effect": 30, "base_cost": 8_000},
    {"id": "paid_ads", "name": "Paid Ads", "type": "click", "effect": 200, "base_cost": 150_000},
    {"id": "viral_referral", "name": "Viral Referral Loop", "type": "click", "effect": 1_500, "base_cost": 3e6},
    {"id": "influencer_army", "name": "Influencer Army", "type": "click", "effect": 12_000, "base_cost": 6e7},
    {"id": "community_flywheel", "name": "Community Flywheel", "type": "synergy", "effect": 1, "base_cost": 10_000},
    {"id": "intern", "name": "Intern", "type": "passive", "effect": 1, "base_cost": 50},
    {"id": "freelancer", "name": "Freelancer", "type": "passive", "effect": 6, "base_cost": 600},
    {"id": "automation_bot", "name": "Automation Bot", "type": "passive", "effect": 40, "base_cost": 7_000},
    {"id": "growth_team", "name": "Growth Team", "type": "passive", "effect": 250, "base_cost": 80_000},
    {"id": "ai_agent", "name": "AI Agent", "type": "passive", "effect": 1_600, "base_cost": 1e6},
    {"id": "data_center", "name": "Data Center", "type": "passive", "effect": 10_000, "base_cost": 1.4e7},
    {"id": "cloud_infra", "name": "Cloud Infrastructure", "type": "passive", "effect": 65_000, "base_cost": 2e8},
    {"id": "global_expansion", "name": "Global Expansion", "type": "passive", "effect": 430_000, "base_cost": 3.3e9},
    {"id": "satellite_network", "name": "Satellite Network", "type": "passive", "effect": 2.9e6, "base_cost": 5e10},
    {"id": "quantum_ai", "name": "Quantum AI", "type": "passive", "effect": 2e7, "base_cost": 7.5e11},
]
for i, u in enumerate(UPGRADES, 1):
    u["sort_order"] = i
    unit = {"click": " per click", "passive": "/sec", "synergy": "% of /sec per click"}[u["type"]]
    u["description"] = f"+{u['effect']:g}{unit}"
UPGRADES_BY_ID = {u["id"]: u for u in UPGRADES}


def upgrade_cost(base_cost: float, level: int) -> float:
    return round(base_cost * COST_GROWTH ** level, 2)


def bulk_cost(base_cost: float, level: int, count: int) -> float:
    """Total price of `count` levels starting at `level` (geometric series)."""
    if count <= 0:
        return 0.0
    first = base_cost * COST_GROWTH ** level
    return round(first * (COST_GROWTH ** count - 1) / (COST_GROWTH - 1), 2)


def max_affordable(base_cost: float, level: int, budget: float, cap: int = 1000) -> int:
    first = base_cost * COST_GROWTH ** level
    if budget < first:
        return 0
    n = int(math.floor(math.log(1 + budget * (COST_GROWTH - 1) / first) / math.log(COST_GROWTH)))
    while n > 0 and bulk_cost(base_cost, level, n) > budget:  # float safety
        n -= 1
    return min(n, cap)


def milestone_multiplier(level: int) -> int:
    return 2 ** sum(1 for m in MILESTONES if level >= m)


def next_milestone(level: int) -> int | None:
    return next((m for m in MILESTONES if m > level), None)


def upgrade_output(upgrade: dict, level: int) -> float:
    return upgrade["effect"] * level * milestone_multiplier(level) if level > 0 else 0.0


# ---------------------------------------------------------------- campaigns
# Marketing campaigns replace the old 3D base. The player spends users to
# launch a timed campaign; when it ends they collect a bigger reward plus
# "brand" XP. Cost and reward are expressed in seconds of the player's
# production when the campaign is launched (production = passive income +
# CAMPAIGN_CLICK_RATE clicks per second), so campaigns stay relevant at every
# stage. Net gain is ~0.3 s of production per second of campaign, per slot.
CAMPAIGN_CLICK_RATE = 2.0
CAMPAIGN_MIN_RATE = 1.0
CAMPAIGNS = [
    {"id": "social_post", "duration": 5 * 60, "cost_seconds": 60, "reward_seconds": 150, "xp": 1, "unlock_total": 0},
    {"id": "influencer_collab", "duration": 30 * 60, "cost_seconds": 300, "reward_seconds": 840, "xp": 5, "unlock_total": 100_000},
    {"id": "tv_spot", "duration": 2 * 3600, "cost_seconds": 1_200, "reward_seconds": 3_360, "xp": 18, "unlock_total": 10_000_000},
    {"id": "super_bowl", "duration": 8 * 3600, "cost_seconds": 3_600, "reward_seconds": 12_240, "xp": 60, "unlock_total": 1_000_000_000},
]
CAMPAIGNS_BY_ID = {c["id"]: c for c in CAMPAIGNS}

# Brand level: permanent (kept through prestige), it replaces the bonuses the
# base buildings used to give. Cumulative XP for level n = 5 * n * (n + 1) / 2.
BRAND_MAX_LEVEL = 50
BRAND_CLICK_BONUS_PER_LEVEL = 0.02
BRAND_PASSIVE_BONUS_PER_LEVEL = 0.02
BRAND_OFFLINE_HOURS_EVERY = 5  # +1 h of offline earnings every 5 levels
BRAND_SLOT_LEVELS = (0, 3, 8)  # campaign slots unlocked at these levels

BASE_OFFLINE_HOURS = 8
MAX_OFFLINE_HOURS = 24


def brand_xp_for_level(level: int) -> int:
    return 5 * level * (level + 1) // 2


def brand_level(xp: float) -> int:
    level = 0
    while level < BRAND_MAX_LEVEL and xp >= brand_xp_for_level(level + 1):
        level += 1
    return level


def brand_bonuses(level: int) -> dict:
    return {
        "click": round(level * BRAND_CLICK_BONUS_PER_LEVEL, 6),
        "passive": round(level * BRAND_PASSIVE_BONUS_PER_LEVEL, 6),
        "offline_hours": level // BRAND_OFFLINE_HOURS_EVERY,
        "slots": sum(1 for lv in BRAND_SLOT_LEVELS if level >= lv),
    }


def campaign_rate(effective_passive: float, effective_click: float) -> float:
    return max(CAMPAIGN_MIN_RATE, effective_passive + effective_click * CAMPAIGN_CLICK_RATE)


def campaign_price(campaign: dict, rate: float) -> tuple[float, float]:
    """(cost, reward) in users for a campaign launched at this production rate."""
    return round(campaign["cost_seconds"] * rate, 2), round(campaign["reward_seconds"] * rate, 2)


# ---------------------------------------------------------------- acquisitions
# Startups to buy out, then integrate level by level (price x3 per level).
# Each one boosts a different part of the game. They are part of the current
# run: prestige sells them with the rest of the company.
# effect: click/passive/all (+x per level to that multiplier), campaign
# (+x campaign rewards), viral (+x viral cash, +frenzy_add to the frenzy
# multiplier), offline (+x hours), daily (+x daily bonus).
ACQUISITION_COST_GROWTH = 3.0
ACQUISITIONS = [
    {"id": "inbox_app", "effect": "click", "per_level": 0.10, "max_level": 10, "base_cost": 25_000, "unlock_total": 50_000},
    {"id": "crm_saas", "effect": "passive", "per_level": 0.10, "max_level": 10, "base_cost": 150_000, "unlock_total": 250_000},
    {"id": "meme_studio", "effect": "viral", "per_level": 0.25, "frenzy_add": 0.5, "max_level": 10, "base_cost": 400_000, "unlock_total": 1_000_000},
    {"id": "ad_network", "effect": "campaign", "per_level": 0.08, "max_level": 10, "base_cost": 2_000_000, "unlock_total": 5_000_000},
    {"id": "cloud_backup", "effect": "offline", "per_level": 1, "max_level": 5, "base_cost": 10_000_000, "unlock_total": 25_000_000},
    {"id": "loyalty_app", "effect": "daily", "per_level": 0.20, "max_level": 10, "base_cost": 40_000_000, "unlock_total": 100_000_000},
    {"id": "ai_lab", "effect": "all", "per_level": 0.06, "max_level": 10, "base_cost": 300_000_000, "unlock_total": 750_000_000},
    {"id": "social_network", "effect": "all", "per_level": 0.15, "max_level": 10, "base_cost": 2e10, "unlock_total": 5e10},
]
ACQUISITIONS_BY_ID = {a["id"]: a for a in ACQUISITIONS}


def acquisition_cost(acq: dict, level: int) -> float:
    """Price of the next level (level 0 -> 1 is the buyout)."""
    return round(acq["base_cost"] * ACQUISITION_COST_GROWTH ** level, 2)


def acquisition_bonuses(levels: dict[str, int]) -> dict:
    out = {"click": 0.0, "passive": 0.0, "campaign": 0.0, "viral": 0.0, "frenzy_add": 0.0, "offline_hours": 0, "daily": 0.0}
    for acq_id, level in levels.items():
        a = ACQUISITIONS_BY_ID.get(acq_id)
        if not a or level <= 0:
            continue
        level = min(level, a["max_level"])
        e, v = a["effect"], a["per_level"] * level
        if e == "all":
            out["click"] += v
            out["passive"] += v
        elif e == "offline":
            out["offline_hours"] += int(v)
        elif e == "viral":
            out["viral"] += v
            out["frenzy_add"] += a["frenzy_add"] * level
        else:
            out[e] += v
    return {k: round(v, 6) if isinstance(v, float) else v for k, v in out.items()}


# ---------------------------------------------------------------- expansion
# World expansion: open new regions one after the other (HQ in Europe).
# Each region is PERMANENT (kept through prestige) and adds a bonus to both
# click power and income. Prices are absolute and grow x10 per region, gated
# by lifetime users so the path spans many prestige runs.
REGIONS = [
    {"id": "north_america", "bonus": 0.10, "cost": 1e7, "unlock_total": 2e7},
    {"id": "latin_america", "bonus": 0.15, "cost": 1e8, "unlock_total": 2e8},
    {"id": "africa", "bonus": 0.20, "cost": 1e9, "unlock_total": 2e9},
    {"id": "middle_east", "bonus": 0.25, "cost": 1e10, "unlock_total": 2e10},
    {"id": "south_asia", "bonus": 0.30, "cost": 1e11, "unlock_total": 2e11},
    {"id": "east_asia", "bonus": 0.40, "cost": 1e12, "unlock_total": 2e12},
    {"id": "oceania", "bonus": 0.50, "cost": 1e13, "unlock_total": 2e13},
]
HQ_REGION = "europe"


def expansion_bonus(regions_open: int) -> float:
    return round(sum(r["bonus"] for r in REGIONS[: max(0, regions_open)]), 6)


# ---------------------------------------------------------------- funding
# Funding rounds, raised one after the other when the startup's production
# ("valuation": income + 2 clicks/s, the campaign rate) reaches a threshold.
# Each round pays cash (seconds of production), adds a multiplier to click and
# income, and unlocks a mechanic. Rounds belong to the run: prestige resets them.
FUNDING_ROUNDS = [
    {"id": "seed", "min_rate": 1e3, "bonus": 0.10, "cash_seconds": 600, "perk": "upgrade_discount"},
    {"id": "series_a", "min_rate": 5e4, "bonus": 0.15, "cash_seconds": 900, "perk": "campaign_slot"},
    {"id": "series_b", "min_rate": 1e6, "bonus": 0.20, "cash_seconds": 1_200, "perk": "viral_rush"},
    {"id": "series_c", "min_rate": 2.5e7, "bonus": 0.25, "cash_seconds": 1_800, "perk": "offline_hours"},
    {"id": "ipo", "min_rate": 1e9, "bonus": 0.30, "cash_seconds": 3_600, "perk": "fast_campaigns"},
]
SEED_UPGRADE_DISCOUNT = 0.10     # seed: upgrades cost 10% less
SERIES_C_OFFLINE_HOURS = 6       # series C: +6 h of offline earnings
VIRAL_RUSH_INTERVAL = 45         # series B: viral moments every 45 s instead of 90 s
IPO_CAMPAIGN_SPEED = 2           # IPO: campaigns last half as long


def funding_perks(round_count: int) -> dict:
    """Perks unlocked after `round_count` rounds (0..len(FUNDING_ROUNDS))."""
    done = FUNDING_ROUNDS[: max(0, round_count)]
    perks = {r["perk"] for r in done}
    return {
        "bonus": round(sum(r["bonus"] for r in done), 6),
        "upgrade_discount": SEED_UPGRADE_DISCOUNT if "upgrade_discount" in perks else 0.0,
        "campaign_slots": 1 if "campaign_slot" in perks else 0,
        "viral_rush": "viral_rush" in perks,
        "offline_hours": SERIES_C_OFFLINE_HOURS if "offline_hours" in perks else 0,
        "campaign_speed": IPO_CAMPAIGN_SPEED if "fast_campaigns" in perks else 1,
    }


# ---------------------------------------------------------------- daily
DAILY_STREAK_MULTIPLIERS = {1: 1.0, 2: 1.5, 3: 2.0, 4: 3.0, 5: 4.0, 6: 5.0, 7: 10.0}
DAILY_BASE_REWARD = 100
DAILY_PRODUCTION_SECONDS = 300  # 5 min of production (+50 clicks) per streak unit


def daily_reward(effective_passive: float, effective_click: float, streak_day: int) -> int:
    base = max(DAILY_BASE_REWARD, effective_passive * DAILY_PRODUCTION_SECONDS + effective_click * 50)
    return int(base * DAILY_STREAK_MULTIPLIERS.get(streak_day, 1.0))
