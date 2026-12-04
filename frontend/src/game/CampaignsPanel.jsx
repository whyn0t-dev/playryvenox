import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Clapperboard, Clock, Gift, Loader2, Lock, Megaphone, Smartphone, Sparkles, Star, Tv } from "lucide-react";
import { api } from "../lib/api";
import { formatCost, formatDuration, formatNumber } from "./format";

const ICONS = { social_post: Smartphone, influencer_collab: Sparkles, tv_spot: Tv, super_bowl: Clapperboard };

function formatLength(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h && m) return `${h} h ${m} min`;
  if (h) return `${h} h`;
  return `${m} min`;
}

function formatLeft(seconds) {
  if (seconds >= 3600) {
    const h = Math.floor(seconds / 3600);
    return `${h}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  }
  return formatDuration(seconds);
}

/**
 * Marketing campaigns: spend users now, collect a bigger reward + brand XP
 * when the timer ends. Prices come from the server (they follow production).
 */
export default function CampaignsPanel({ engine, users }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [fetchedAt, setFetchedAt] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(null);
  const [failed, setFailed] = useState(false);

  const apply = useCallback((d) => {
    setData(d);
    setFetchedAt(Date.now());
    setNow(Date.now());
  }, []);

  const load = useCallback(() => {
    api
      .get("/campaigns/state")
      .then((r) => {
        apply(r.data);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [apply]);

  // prices follow production: reload when it changes (upgrade bought, level up…)
  const clickPower = engine.state?.click_power;
  const passive = engine.state?.passive_income;
  useEffect(load, [load, clickPower, passive]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const running = useMemo(() => {
    if (!data) return [];
    const elapsed = Math.floor((now - fetchedAt) / 1000);
    return data.running.map((r) => {
      const left = Math.max(0, r.seconds_left - elapsed);
      return { ...r, left, ready: r.ready || left <= 0 };
    });
  }, [data, now, fetchedAt]);

  if (!data) {
    return failed ? (
      <div className="mt-8 text-center">
        <button className="game-btn game-btn--primary" onClick={load}>{t("common.retry")}</button>
      </div>
    ) : (
      <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-primary" />
    );
  }

  const readyList = running.filter((r) => r.ready);
  const readyReward = readyList.reduce((sum, r) => sum + r.reward, 0);
  const freeSlots = Math.max(0, data.slots - running.length);

  const launch = async (id) => {
    setBusy(id);
    const res = await engine.launchCampaign(id);
    if (res) apply(res);
    else load();
    setBusy(null);
  };
  const collect = async () => {
    setBusy("collect");
    const res = await engine.collectCampaigns();
    if (res) apply(res);
    else load();
    setBusy(null);
  };

  return (
    <div className="space-y-4" data-testid="campaigns-panel">
      <BrandCard brand={data.brand} />

      <section>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="font-display text-base font-bold">{t("campaigns.running")}</h3>
          <span className="text-xs text-muted-foreground">{t("campaigns.slots", { used: running.length, total: data.slots })}</span>
        </div>
        {readyList.length > 0 && (
          <button className="game-btn game-btn--primary mb-2 w-full" onClick={collect} disabled={!!busy} data-testid="campaigns-collect-btn">
            {busy === "collect" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gift className="h-4 w-4" />}
            {t("campaigns.collect", { amount: formatNumber(readyReward) })}
          </button>
        )}
        <div className="space-y-2">
          {running.map((r) => {
            const Icon = ICONS[r.campaign_id] || Megaphone;
            const pct = r.duration ? Math.min(100, ((r.duration - r.left) / r.duration) * 100) : 100;
            return (
              <div key={r.slot} className="upgrade-card" style={r.ready ? { borderColor: "hsl(46 100% 62% / 0.55)" } : undefined}>
                <div className="flex items-center gap-3">
                  <div className="upgrade-icon upgrade-icon--passive"><Icon className="h-5 w-5" /></div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold">{t(`campaigns.items.${r.campaign_id}.name`)}</div>
                    <div className="text-xs text-muted-foreground">
                      +{formatNumber(r.reward)} · +{r.xp} {t("campaigns.xp")}
                    </div>
                  </div>
                  <span className={`text-sm font-bold tabular-nums ${r.ready ? "text-launch-300" : ""}`}>
                    {r.ready ? t("campaigns.ready") : formatLeft(r.left)}
                  </span>
                </div>
                <div className="progress-bar mt-2">
                  <div className="progress-bar-fill" style={{ width: `${pct}%`, background: r.ready ? undefined : "#34DFA2" }} />
                </div>
              </div>
            );
          })}
          {Array.from({ length: freeSlots }).map((_, i) => (
            <div key={`free-${i}`} className="upgrade-card border-dashed text-center text-xs text-muted-foreground">
              {t("campaigns.freeSlot")}
            </div>
          ))}
        </div>
      </section>

      <section>
        <h3 className="mb-1 font-display text-base font-bold">{t("campaigns.catalog")}</h3>
        <p className="mb-2 text-xs text-muted-foreground">{t("campaigns.hint")}</p>
        <div className="space-y-2">
          {data.catalog.map((c) => {
            const Icon = ICONS[c.id] || Megaphone;
            const affordable = users >= c.cost;
            const disabled = !c.unlocked || freeSlots === 0 || !affordable || !!busy;
            return (
              <div key={c.id} className={`upgrade-card flex items-center gap-3 ${c.unlocked ? (affordable && freeSlots ? "can-afford" : "") : "is-locked"}`} data-testid={`campaign-${c.id}`}>
                <div className="upgrade-icon upgrade-icon--click">{c.unlocked ? <Icon className="h-5 w-5" /> : <Lock className="h-5 w-5" />}</div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold">{t(`campaigns.items.${c.id}.name`)}</div>
                  {c.unlocked ? (
                    <div className="text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{formatLength(c.duration)}</span>
                      {" · "}
                      <span className="font-semibold text-foreground">+{formatNumber(c.reward)}</span>
                      {" · "}+{c.xp} {t("campaigns.xp")}
                    </div>
                  ) : (
                    <div className="text-xs text-muted-foreground">{t("campaigns.unlockAt", { amount: formatNumber(c.unlock_total, 0) })}</div>
                  )}
                </div>
                <button
                  className="buy-btn buy-btn--click"
                  onClick={() => launch(c.id)}
                  disabled={disabled}
                  aria-label={`${t("campaigns.launch")} ${t(`campaigns.items.${c.id}.name`)}`}
                  data-testid={`launch-${c.id}-btn`}
                >
                  {busy === c.id ? (
                    <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                  ) : (
                    <span className="flex flex-col leading-tight">
                      <span>{formatCost(c.cost)}</span>
                      <span className="text-[10px] opacity-80">{t("campaigns.launch")}</span>
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
        {freeSlots === 0 && <p className="mt-2 text-xs text-muted-foreground">{t("campaigns.noSlot")}</p>}
      </section>
    </div>
  );
}

function BrandCard({ brand }) {
  const { t } = useTranslation();
  const maxed = brand.next_level_xp == null;
  const pct = maxed ? 100 : Math.min(100, ((brand.xp - brand.level_xp) / (brand.next_level_xp - brand.level_xp)) * 100);
  const nextSlot = brand.slot_levels.find((lv) => lv > brand.level);
  const b = brand.bonuses;
  return (
    <div className="upgrade-card" style={{ borderColor: "hsl(255 100% 72% / 0.4)" }}>
      <div className="flex items-center gap-2">
        <Star className="h-5 w-5 text-ultraviolet-300" />
        <h3 className="font-display text-lg font-bold">{t("campaigns.brand.title", { level: brand.level })}</h3>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t("campaigns.brand.explain")}</p>
      <div className="mt-2 flex items-center gap-2">
        <div className="progress-bar flex-1"><div className="progress-bar-fill" style={{ width: `${pct}%`, background: "#A285FF" }} /></div>
        <span className="text-xs font-bold tabular-nums">
          {maxed ? t("campaigns.brand.max") : `${Math.floor(brand.xp)}/${brand.next_level_xp} ${t("campaigns.xp")}`}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
        <span className="level-badge">{t("campaigns.brand.click", { pct: Math.round(b.click * 100) })}</span>
        <span className="level-badge">{t("campaigns.brand.passive", { pct: Math.round(b.passive * 100) })}</span>
        <span className="level-badge">{t("campaigns.brand.offline", { hours: b.offline_hours })}</span>
        {nextSlot != null && <span className="level-badge">{t("campaigns.brand.nextSlot", { level: nextSlot })}</span>}
      </div>
    </div>
  );
}
