import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Globe2, Loader2, Lock, MapPin, Plane } from "lucide-react";
import { api } from "../lib/api";
import { formatCost, formatNumber } from "./format";

/* Stylised low-poly world (equirectangular, 1000 x 500). */
const LAND = [
  "M60,90 L180,60 L300,55 L333,97 L292,153 L250,194 L222,208 L167,153 L120,110 Z", // North America
  "M278,222 L333,236 L403,272 L347,347 L306,403 L292,306 L270,250 Z", // South America
  "M472,83 L583,69 L590,110 L556,139 L486,147 L465,115 Z", // Europe
  "M458,167 L583,161 L639,222 L611,292 L569,344 L533,292 L458,222 Z", // Africa
  "M597,147 L667,167 L653,208 L619,214 Z", // Middle East
  "M611,69 L903,56 L986,69 L889,125 L833,167 L792,222 L750,189 L717,228 L689,183 L667,139 L610,110 Z", // Asia
  "M819,306 L875,283 L917,319 L903,356 L828,347 Z", // Australia
];
const LABEL_BELOW = new Set(["south_asia", "latin_america", "oceania"]);
const PINS = {
  europe: [528, 108], north_america: [230, 135], latin_america: [335, 295], africa: [548, 240],
  middle_east: [630, 180], south_asia: [712, 200], east_asia: [835, 140], oceania: [868, 322],
};

/**
 * World expansion: open regions one after the other. Each region is
 * permanent (kept through prestige) and boosts click power and income.
 */
export default function ExpansionPanel({ engine, users }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    api
      .get("/expansion/state")
      .then((r) => {
        setData(r.data);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  if (!data) {
    return failed ? (
      <div className="mt-8 text-center">
        <button className="game-btn game-btn--primary" onClick={load}>{t("common.retry")}</button>
      </div>
    ) : (
      <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-primary" />
    );
  }

  // live lifetime total (the panel data is only fetched when the tab opens)
  const liveTotal = Math.max(data.total_users_generated, engine.state?.total_users_generated || 0);
  const next = data.regions.find((r) => r.state === "next");
  const reachable = next && liveTotal >= next.unlock_total;
  const affordable = reachable && users >= next.cost;
  const path = [data.hq, ...data.regions.map((r) => r.id)];

  const open = async () => {
    setBusy(true);
    const res = await engine.openRegion(next.id);
    if (res) setData(res);
    else load();
    setBusy(false);
  };

  return (
    <div className="space-y-3" data-testid="expansion-panel">
      <div className="expansion-map">
        <svg viewBox="0 0 1000 440" role="img" aria-label={t("expansion.mapLabel", { n: data.regions_open, total: data.regions.length })}>
          {LAND.map((d, i) => <path key={i} d={d} className="expansion-map__land" />)}
          {path.slice(1).map((id, i) => {
            const [x1, y1] = PINS[path[i]];
            const [x2, y2] = PINS[id];
            const state = data.regions[i].state;
            return <line key={id} x1={x1} y1={y1} x2={x2} y2={y2} className={`expansion-map__route expansion-map__route--${state}`} />;
          })}
          <Pin id={data.hq} xy={PINS[data.hq]} state="hq" label={t("expansion.regions.europe")} />
          {data.regions.map((r) => (
            <Pin key={r.id} id={r.id} xy={PINS[r.id]} state={r.state} label={t(`expansion.regions.${r.id}`)} />
          ))}
        </svg>
      </div>

      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t("expansion.hint")}</p>
        <span className="level-badge shrink-0">{t("expansion.totalBonus", { pct: Math.round(data.total_bonus * 100) })}</span>
      </div>

      {next ? (
        <div className={`upgrade-card ${affordable ? "can-afford" : ""}`} data-testid="expansion-next">
          <div className="flex items-center gap-3">
            <div className="upgrade-icon upgrade-icon--click"><Plane className="h-5 w-5" /></div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold">{t("expansion.nextTitle", { name: t(`expansion.regions.${next.id}`) })}</div>
              <div className="text-xs text-muted-foreground">
                {reachable
                  ? t("expansion.effect", { pct: Math.round(next.bonus * 100) })
                  : t("expansion.unlockAt", { amount: formatNumber(next.unlock_total, 0) })}
              </div>
            </div>
            <button
              className="buy-btn buy-btn--click"
              onClick={open}
              disabled={!affordable || busy}
              aria-label={t("expansion.open")}
              data-testid="expansion-open-btn"
            >
              {busy ? (
                <Loader2 className="mx-auto h-4 w-4 animate-spin" />
              ) : (
                <span className="flex flex-col leading-tight">
                  <span>{formatCost(next.cost)}</span>
                  <span className="text-[10px] opacity-80">{t("expansion.open")}</span>
                </span>
              )}
            </button>
          </div>
          {!reachable && (
            <div className="progress-bar mt-2">
              <div
                className="progress-bar-fill"
                style={{ width: `${Math.min(100, (Math.log10(Math.max(1, liveTotal)) / Math.log10(next.unlock_total)) * 100)}%` }}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="upgrade-card text-center font-display font-bold">{t("expansion.done")}</div>
      )}

      <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        <li className="flex items-center gap-2 rounded-xl bg-background/40 px-3 py-2 text-sm">
          <MapPin className="h-4 w-4 text-launch-300" />
          <span className="flex-1 truncate font-semibold">{t("expansion.regions.europe")}</span>
          <span className="text-xs text-muted-foreground">{t("expansion.hq")}</span>
        </li>
        {data.regions.map((r) => (
          <li key={r.id} className={`flex items-center gap-2 rounded-xl bg-background/40 px-3 py-2 text-sm ${r.state === "later" ? "opacity-55" : ""}`}>
            {r.state === "open" ? <Check className="h-4 w-4 text-launch-300" /> : r.state === "next" ? <Globe2 className="h-4 w-4" /> : <Lock className="h-4 w-4 text-muted-foreground" />}
            <span className="flex-1 truncate font-semibold">{t(`expansion.regions.${r.id}`)}</span>
            <span className="text-xs text-muted-foreground">+{Math.round(r.bonus * 100)} %</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{t("expansion.permanentNote")}</p>
    </div>
  );
}

function Pin({ id, xy, state, label }) {
  const [x, y] = xy;
  const below = LABEL_BELOW.has(id);
  return (
    <g className={`expansion-pin expansion-pin--${state}`} transform={`translate(${x} ${y})`}>
      {state === "next" && <circle r="20" className="expansion-pin__pulse" />}
      <circle r="9" className="expansion-pin__dot" />
      <text y={below ? 34 : -16} textAnchor="middle" className="expansion-pin__label">{label}</text>
    </g>
  );
}
