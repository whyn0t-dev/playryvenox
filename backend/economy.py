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


# ---------------------------------------------------------------- base
# Buildings now feed the main loop. Price of each extra building of a type
# grows ×1.25 so bonuses cannot be stacked for free.
BUILDING_BASE_COSTS = {
    "core": 0,
    "wall": 3_000,
    "defense_tower": 15_000,
    "helicopter": 150_000,
    "generator": 200_000,
    "storage": 500_000,
}
BUILDING_COST_GROWTH = 1.25
BUILDING_BONUSES = {
    "generator": {"passive": 0.05},
    "helicopter": {"click": 0.05},
    "defense_tower": {"passive": 0.02, "click": 0.02},
    "storage": {"offline_hours": 2},
    "wall": {},
}
BASE_OFFLINE_HOURS = 8
MAX_OFFLINE_HOURS = 24


def building_cost(building_type: str, owned_of_type: int) -> float:
    return round(BUILDING_BASE_COSTS[building_type] * BUILDING_COST_GROWTH ** owned_of_type, 2)


# ---------------------------------------------------------------- daily
DAILY_STREAK_MULTIPLIERS = {1: 1.0, 2: 1.5, 3: 2.0, 4: 3.0, 5: 4.0, 6: 5.0, 7: 10.0}
DAILY_BASE_REWARD = 100
DAILY_PRODUCTION_SECONDS = 300  # 5 min of production (+50 clicks) per streak unit


def daily_reward(effective_passive: float, effective_click: float, streak_day: int) -> int:
    base = max(DAILY_BASE_REWARD, effective_passive * DAILY_PRODUCTION_SECONDS + effective_click * 50)
    return int(base * DAILY_STREAK_MULTIPLIERS.get(streak_day, 1.0))
