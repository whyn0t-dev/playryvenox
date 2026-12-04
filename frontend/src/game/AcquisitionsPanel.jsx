import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BrainCircuit, Briefcase, CloudUpload, Gift, HelpCircle, Laugh, Loader2, Lock, Mail, Network, Radio, UsersRound,
} from "lucide-react";
import { api } from "../lib/api";
import { formatCost, formatNumber } from "./format";

const ICONS = {
  inbox_app: Mail, crm_saas: Briefcase, meme_studio: Laugh, ad_network: Radio,
  cloud_backup: CloudUpload, loyalty_app: Gift, ai_lab: BrainCircuit, social_network: UsersRound,
};
const COLORS = { click: "click", passive: "passive", all: "synergy" };

/** Text for the bonus a startup gives at `level` (or per level when level is null). */
function effectText(t, s, level) {
  const n = level == null ? 1 : level;
  const pct = (v) => Math.round(v * n * 100);
  switch (s.effect) {
    case "click": return t("acquisitions.effects.click", { pct: pct(s.per_level) });
    case "passive": return t("acquisitions.effects.passive", { pct: pct(s.per_level) });
    case "all": return t("acquisitions.effects.all", { pct: pct(s.per_level) });
    case "campaign": return t("acquisitions.effects.campaign", { pct: pct(s.per_level) });
    case "daily": return t("acquisitions.effects.daily", { pct: pct(s.per_level) });
    case "offline": return t("acquisitions.effects.offline", { hours: s.per_level * n });
    case "viral": return t("acquisitions.effects.viral", { pct: pct(s.per_level), mult: +(s.frenzy_add * n).toFixed(1) });
    default: return "";
  }
}

/**
 * Startups to buy out, then integrate level by level (price x3 per level).
 * They belong to the current run: prestige sells them with the company.
 */
export default function AcquisitionsPanel({ engine, users }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    api
      .get("/acquisitions/state")
      .then((r) => {
        setData(r.data);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  // unlocks depend on lifetime total: reload after a prestige or a resync
  const total = engine.state?.prestige?.total_prestiges;
  useEffect(load, [load, total]);

  // live lifetime total: a startup appears as soon as its threshold is passed
  const liveTotal = engine.state?.total_users_generated || 0;
  const visible = useMemo(() => {
    if (!data) return { list: [], teaser: null };
    const startups = data.startups.map((s) => ({ ...s, unlocked: s.unlocked || liveTotal >= s.unlock_total }));
    const firstLocked = startups.findIndex((s) => !s.unlocked);
    return firstLocked === -1
      ? { list: startups, teaser: null }
      : { list: startups.slice(0, firstLocked), teaser: startups[firstLocked] };
  }, [data, liveTotal]);

  if (!data) {
    return failed ? (
      <div className="mt-8 text-center">
        <button className="game-btn game-btn--primary" onClick={load}>{t("common.retry")}</button>
      </div>
    ) : (
      <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-primary" />
    );
  }

  const buy = async (id) => {
    setBusy(id);
    const res = await engine.buyAcquisition(id);
    if (res) setData(res);
    else load();
    setBusy(null);
  };

  const owned = data.startups.filter((s) => s.level > 0).length;

  return (
    <div className="space-y-3" data-testid="acquisitions-panel">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t("acquisitions.hint")}</p>
        <span className="level-badge shrink-0">{t("acquisitions.owned", { n: owned, total: data.startups.length })}</span>
      </div>

      {visible.list.map((s) => {
        const Icon = ICONS[s.id] || Network;
        const maxed = s.level >= s.max_level;
        const affordable = !maxed && users >= s.cost;
        const color = COLORS[s.effect] || "click";
        return (
          <div key={s.id} className={`upgrade-card ${affordable ? "can-afford" : ""}`} data-testid={`startup-${s.id}`}>
            <div className="flex items-center gap-3">
              <div className={`upgrade-icon upgrade-icon--${color}`}><Icon className="h-5 w-5" /></div>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="truncate text-sm font-bold">{t(`acquisitions.items.${s.id}.name`)}</span>
                  {s.level > 0 && <span className="level-badge">{t("acquisitions.level", { n: s.level, max: s.max_level })}</span>}
                </div>
                <div className="text-xs text-muted-foreground">
                  {s.level > 0 ? (
                    <>
                      <span className="font-semibold text-foreground">{effectText(t, s, s.level)}</span>
                      {!maxed && <> · {t("acquisitions.next", { effect: effectText(t, s, null) })}</>}
                    </>
                  ) : (
                    <>{t(`acquisitions.items.${s.id}.desc`)} · {t("acquisitions.perLevel", { effect: effectText(t, s, null) })}</>
                  )}
                </div>
              </div>
              <button
                className={`buy-btn buy-btn--${color === "synergy" ? "synergy" : color}`}
                onClick={() => buy(s.id)}
                disabled={maxed || !affordable || !!busy}
                aria-label={`${s.level ? t("acquisitions.integrate") : t("acquisitions.buyout")} ${t(`acquisitions.items.${s.id}.name`)}`}
                data-testid={`buy-startup-${s.id}-btn`}
              >
                {busy === s.id ? (
                  <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                ) : maxed ? (
                  <span className="text-xs">{t("acquisitions.maxed")}</span>
                ) : (
                  <span className="flex flex-col leading-tight">
                    <span>{formatCost(s.cost)}</span>
                    <span className="text-[10px] opacity-80">{s.level ? t("acquisitions.integrate") : t("acquisitions.buyout")}</span>
                  </span>
                )}
              </button>
            </div>
            {s.level > 0 && (
              <div className="mt-2 flex gap-1" aria-hidden="true">
                {Array.from({ length: s.max_level }).map((_, i) => (
                  <span key={i} className="h-1.5 flex-1 rounded-full" style={{ background: i < s.level ? "hsl(var(--primary))" : "hsl(243 36% 28%)" }} />
                ))}
              </div>
            )}
          </div>
        );
      })}

      {visible.teaser && (
        <div className="upgrade-card is-locked flex items-center gap-3">
          <div className="upgrade-icon upgrade-icon--click"><HelpCircle className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">{t("acquisitions.lockedName")}</div>
            <div className="text-xs text-muted-foreground">{t("acquisitions.unlockAt", { amount: formatNumber(visible.teaser.unlock_total, 0) })}</div>
          </div>
          <Lock className="h-4 w-4 text-muted-foreground" />
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t("acquisitions.prestigeNote")}</p>
    </div>
  );
}
