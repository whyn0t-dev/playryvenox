import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Loader2, Lock, Rocket, TrendingUp } from "lucide-react";
import { api } from "../lib/api";
import { formatNumber, formatRate } from "./format";

/**
 * Funding rounds (seed -> IPO). A round is raised when the valuation (income
 * + 2 clicks/s) reaches its threshold: cash now, a multiplier and a perk for
 * the rest of the run. Prestige resets the rounds.
 */
export default function FundingPanel({ engine }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    api
      .get("/funding/state")
      .then((r) => {
        setData(r.data);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  // the valuation follows production: reload when it changes
  const clickPower = engine.state?.click_power;
  const passive = engine.state?.passive_income;
  useEffect(load, [load, clickPower, passive]);

  if (!data) {
    return failed ? (
      <div className="mt-8 text-center">
        <button className="game-btn game-btn--primary" onClick={load}>{t("common.retry")}</button>
      </div>
    ) : (
      <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-primary" />
    );
  }

  const next = data.rounds.find((r) => r.state === "next");
  const pct = next ? Math.min(100, (Math.log10(Math.max(1, data.valuation_rate)) / Math.log10(next.min_rate)) * 100) : 100;

  const raise = async () => {
    setBusy(true);
    const res = await engine.raiseRound();
    if (res) setData(res);
    else load();
    setBusy(false);
  };

  return (
    <div className="space-y-3" data-testid="funding-panel">
      <div className="upgrade-card" style={{ borderColor: "hsl(255 100% 72% / 0.4)" }}>
        <div className="flex items-center gap-2">
          <TrendingUp className="h-5 w-5 text-ultraviolet-300" />
          <h3 className="font-display text-lg font-bold">{t("funding.valuation", { rate: formatRate(data.valuation_rate) })}</h3>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{t("funding.explain")}</p>
        {next ? (
          <>
            <div className="mt-2 flex items-center gap-2">
              <div className="progress-bar flex-1"><div className="progress-bar-fill" style={{ width: `${pct}%`, background: "#A285FF" }} /></div>
              <span className="text-xs font-bold tabular-nums">{t("funding.target", { rate: formatRate(next.min_rate) })}</span>
            </div>
            <button className="game-btn game-btn--prestige mt-3 w-full" onClick={raise} disabled={!next.ready || busy} data-testid="funding-raise-btn">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
              {next.ready
                ? t("funding.raise", { name: t(`funding.rounds.${next.id}.name`), amount: formatNumber(next.cash) })
                : t("funding.notReady", { name: t(`funding.rounds.${next.id}.name`) })}
            </button>
          </>
        ) : (
          <p className="mt-2 font-display font-bold">{t("funding.done")}</p>
        )}
      </div>

      <ol className="space-y-2">
        {data.rounds.map((r) => (
          <li
            key={r.id}
            className={`upgrade-card flex items-center gap-3 ${r.state === "later" ? "is-locked" : ""}`}
            style={r.state === "next" && r.ready ? { borderColor: "hsl(255 100% 72% / 0.55)" } : undefined}
          >
            <div className={`upgrade-icon upgrade-icon--${r.state === "raised" ? "passive" : "synergy"}`}>
              {r.state === "raised" ? <Check className="h-5 w-5" /> : r.state === "next" ? <TrendingUp className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate text-sm font-bold">{t(`funding.rounds.${r.id}.name`)}</span>
                <span className="level-badge">+{Math.round(r.bonus * 100)} %</span>
              </div>
              <div className="text-xs text-muted-foreground">{t(`funding.perks.${r.perk}`)}</div>
            </div>
            <span className="shrink-0 text-right text-[11px] text-muted-foreground">
              {r.state === "raised" ? t("funding.raised") : t("funding.at", { rate: formatRate(r.min_rate) })}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">{t("funding.prestigeNote")}</p>
    </div>
  );
}
