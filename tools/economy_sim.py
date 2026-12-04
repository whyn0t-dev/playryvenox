"""Usage: python tools/economy_sim.py [heures...]

Greedy-player simulation of an idle/clicker economy.
Player clicks at CPS while active, buys the upgrade with the best payback."""
import math, sys

def simulate(upgrades, growth, cps=5.0, hours=3.0, milestone=None, synergy=None, dt=1.0):
    levels = {u["id"]: 0 for u in upgrades}
    users = total = 0.0
    t = 0.0
    log, marks = [], {}
    def rates():
        click, passive = 1.0, 0.0
        for u in upgrades:
            lv = levels[u["id"]]
            if not lv: continue
            mult = 2 ** sum(1 for m in (milestone or []) if lv >= m)
            if u["type"] == "click": click += u["effect"] * lv * mult
            elif u["type"] == "passive": passive += u["effect"] * lv * mult
        if synergy:
            pct = levels.get(synergy, 0) * 0.01
            click += passive * pct
        return click, passive
    def cost(u): return u["base_cost"] * growth ** levels[u["id"]]
    last_buy = 0.0; gaps = []
    while t < hours * 3600:
        click, passive = rates()
        gain = (click * cps + passive) * dt
        users += gain; total += gain; t += dt
        # buy best payback repeatedly
        while True:
            best, best_score = None, None
            c0, p0 = rates()
            for u in upgrades:
                c = cost(u)
                levels[u["id"]] += 1; c1, p1 = rates(); levels[u["id"]] -= 1
                delta = (c1 - c0) * cps + (p1 - p0)
                if delta <= 0: continue
                score = c / delta + max(0, c - users) / max(1e-9, c0 * cps + p0)
                if best_score is None or score < best_score: best, best_score = u, score
            if best and cost(best) <= users:
                users -= cost(best); levels[best["id"]] += 1
                gaps.append(t - last_buy); last_buy = t
            else: break
        for m in (1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e12):
            if total >= m and m not in marks: marks[m] = t
    c, p = rates()
    def gap_stats(lo, hi):
        sel = [g for g in gaps]
        return None
    return {"total": total, "click": c, "passive": p, "marks": marks, "buys": len(gaps),
            "gaps_last20": sum(gaps[-20:]) / max(1, len(gaps[-20:])), "levels": levels, "gaps": gaps}

def report(name, r):
    print(f"\n== {name}: total {r['total']:.3g}  click {r['click']:.3g}  /s {r['passive']:.3g}  achats {r['buys']}  "
          f"écart moyen entre achats (20 derniers) {r['gaps_last20']:.0f}s")
    print("   temps pour atteindre: " + ", ".join(f"{m:.0e}: {v/60:.1f}min" for m, v in sorted(r['marks'].items())))


if __name__ == "__main__":
    # Uses the real catalogue from backend/economy.py
    import os, statistics
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "backend"))
    import economy as E
    hours = [float(h) for h in sys.argv[1:]] or [0.25, 1, 3, 10]
    for hrs in hours:
        r = simulate(E.UPGRADES, E.COST_GROWTH, cps=5, hours=hrs, milestone=E.MILESTONES,
                     synergy="community_flywheel", dt=2 if hrs > 3 else 1)
        report(f"{hrs} h de jeu actif (5 clics/s)", r)
        g = r["gaps"]
        print("   écart médian entre achats : %.0fs (début) / %.0fs (fin)" % (
            statistics.median(g[: len(g) // 2] or [0]), statistics.median(g[len(g) // 2 :] or [0])))
