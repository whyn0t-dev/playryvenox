import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import {
  Award, Bot, BrainCircuit, Building2, Cloud, Cpu, Crown, Globe2, HelpCircle, Infinity as InfinityIcon, Loader2, Lock,
  Mail, Megaphone, MousePointerClick, PenLine, Rocket, RotateCcw, Satellite, SendHorizontal, Server, Share2, Trophy,
  UserRound, Users, Zap,
} from "lucide-react";
import { api } from "../lib/api";
import { formatApiErrorDetail } from "../contexts/AuthContext";
import { formatCost, formatNumber, formatRate } from "./format";
import { confetti, floatText } from "./fx";

const ICONS = {
  landing_page: MousePointerClick, email_capture: Mail, growth_copywriting: PenLine, paid_ads: Megaphone,
  viral_referral: Share2, influencer_army: Users, community_flywheel: InfinityIcon,
  intern: UserRound, freelancer: Zap, automation_bot: Bot, growth_team: Rocket, ai_agent: BrainCircuit,
  data_center: Server, cloud_infra: Cloud, global_expansion: Globe2, satellite_network: Satellite, quantum_ai: Cpu,
};

const GROWTH_FALLBACK = 1.15;

/** Price and count for x1 / x10 / max, mirroring the server formulas. */
function purchase(u, mode, users, growth) {
  const first = u.base_cost * Math.pow(growth, u.level);
  const series = (n) => (first * (Math.pow(growth, n) - 1)) / (growth - 1);
  if (mode === "max") {
    if (users < first) return { count: 1, cost: first, affordable: false };
    let n = Math.floor(Math.log(1 + (users * (growth - 1)) / first) / Math.log(growth));
    while (n > 0 && series(n) > users) n--;
    n = Math.min(Math.max(n, 1), 1000);
    return { count: n, cost: series(n), affordable: true };
  }
  const n = mode === "x10" ? 10 : 1;
  const cost = series(n);
  return { count: n, cost, affordable: users >= cost };
}

/* ------------------------------------------------------------ upgrades */
export function UpgradesPanel({ upgrades, users, buying, onBuy, growth = GROWTH_FALLBACK }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState(() => {
    try {
      return window.localStorage.getItem("ryv_buy_mode") || "x1";
    } catch (_) {
      return "x1";
    }
  });
  const changeMode = (m) => {
    setMode(m);
    try {
      window.localStorage.setItem("ryv_buy_mode", m);
    } catch (_) {}
  };

  const groups = useMemo(() => {
    const list = upgrades || [];
    return [
      { type: "click", title: t("upgrades.groups.click") },
      { type: "passive", title: t("upgrades.groups.passive") },
      { type: "synergy", title: t("upgrades.groups.synergy") },
    ].map((g) => {
      const items = list.filter((u) => u.type === g.type);
      // Progressive reveal: everything owned, the next one, and one teaser.
      const firstUnowned = items.findIndex((u) => u.level === 0);
      const visible = firstUnowned === -1 ? items : items.slice(0, firstUnowned + 1);
      const teaser = firstUnowned === -1 ? null : items[firstUnowned + 1] || null;
      return { ...g, visible, teaser };
    }).filter((g) => g.visible.length);
  }, [upgrades, t]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t("upgrades.hint")}</p>
        <div className="buy-toggle" role="group" aria-label={t("upgrades.buyAmount")}>
          {["x1", "x10", "max"].map((m) => (
            <button key={m} aria-pressed={mode === m} onClick={() => changeMode(m)}>
              {m === "max" ? t("upgrades.max") : m.replace("x", "×")}
            </button>
          ))}
        </div>
      </div>

      {groups.map((g) => (
        <section key={g.type}>
          <h3 className="mb-2 font-display text-base font-bold">{g.title}</h3>
          <div className="space-y-2">
            {g.visible.map((u) => (
              <UpgradeRow key={u.id} u={u} mode={mode} users={users} growth={growth} buying={buying} onBuy={onBuy} />
            ))}
            {g.teaser && (
              <div className="upgrade-card is-locked flex items-center gap-3">
                <div className={`upgrade-icon upgrade-icon--${g.type}`}><HelpCircle className="h-5 w-5" /></div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{t("upgrades.lockedName")}</div>
                  <div className="text-xs text-muted-foreground">{t("upgrades.lockedHint")}</div>
                </div>
                <Lock className="h-4 w-4 text-muted-foreground" />
              </div>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

function UpgradeRow({ u, mode, users, growth, buying, onBuy }) {
  const { t } = useTranslation();
  const cardRef = useRef(null);
  const prevLevel = useRef(u.level);
  const prevMult = useRef(u.milestone_mult || 1);
  // purchase feedback: card flash, "+N" rising, and "×2!" when a milestone is crossed
  useEffect(() => {
    const gained = u.level - prevLevel.current;
    const mult = u.milestone_mult || 1;
    if (gained > 0 && cardRef.current) {
      const el = cardRef.current;
      el.classList.remove("just-bought");
      void el.offsetWidth; // restart the animation
      el.classList.add("just-bought");
      const btn = el.querySelector(".buy-btn") || el;
      floatText(btn, `+${gained}`, { color: { click: "#FF8FB1", passive: "#34DFA2", synergy: "#C3B1FF" }[u.type] });
      if (mult > prevMult.current) {
        floatText(el.querySelector(".upgrade-icon") || el, `×${Math.round(mult / prevMult.current)}!`, { color: "#FFD23F", big: true });
        confetti({ amount: 30 });
      }
    }
    prevLevel.current = u.level;
    prevMult.current = mult;
  }, [u.level, u.milestone_mult, u.type]);
  const Icon = ICONS[u.id] || Zap;
  const p = purchase(u, mode, users, growth);
  const name = t(`upgrades.items.${u.id}.name`, u.name);
  const prevMilestone = [0, 10, 25, 50, 100, 150, 200, 300, 400, 500].filter((m) => m <= u.level).pop() || 0;
  const toNext = u.next_milestone ? (u.level - prevMilestone) / (u.next_milestone - prevMilestone) : 1;
  const effectText =
    u.type === "click"
      ? t("upgrades.effectClick", { n: formatRate(u.effect * (u.milestone_mult || 1)) })
      : u.type === "passive"
      ? t("upgrades.effectPassive", { n: formatRate(u.effect * (u.milestone_mult || 1)) })
      : t("upgrades.effectSynergy", { n: u.effect });
  const barColor = { click: "#FF6E9A", passive: "#34DFA2", synergy: "#A285FF" }[u.type];

  return (
    <div ref={cardRef} className={`upgrade-card flex items-center gap-3 ${p.affordable ? "can-afford" : ""}`} data-testid={`upgrade-${u.id}`}>
      <div className={`upgrade-icon upgrade-icon--${u.type}`}>
        <Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-sm font-bold">{name}</span>
          {u.level > 0 && <span className="level-badge">{t("upgrades.level", { n: u.level })}</span>}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {effectText}
          {u.level > 0 && u.type !== "synergy" && (
            <> · {t("upgrades.total", { n: formatRate(u.output) })}{u.type === "passive" ? "/s" : ""}</>
          )}
          {u.milestone_mult > 1 && <span className="ml-1 font-bold text-foreground">×{u.milestone_mult}</span>}
        </div>
        {u.next_milestone && u.level > 0 && (
          <div className="milestone-bar" title={t("upgrades.nextMilestone", { level: u.next_milestone })}>
            <span style={{ width: `${Math.round(toNext * 100)}%`, background: barColor }} />
          </div>
        )}
      </div>
      <button
        className={`buy-btn buy-btn--${u.type}`}
        onClick={() => onBuy(u, mode === "max" ? "max" : p.count)}
        disabled={!p.affordable || !!buying}
        data-testid={`buy-${u.id}-btn`}
        aria-label={`${t("upgrades.buy")} ${name}`}
      >
        {buying === u.id ? (
          <Loader2 className="mx-auto h-4 w-4 animate-spin" />
        ) : (
          <span className="flex flex-col leading-tight">
            <span>{formatCost(p.cost)}</span>
            {p.count > 1 && <span className="text-[10px] opacity-80">×{p.count}</span>}
          </span>
        )}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------ achievements */
export function AchievementsPanel({ refreshKey }) {
  const { t } = useTranslation();
  const [items, setItems] = useState(null);
  useEffect(() => {
    api.get("/achievements").then((r) => setItems(r.data.achievements)).catch(() => setItems([]));
  }, [refreshKey]);
  if (!items) return <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-primary" />;
  const done = items.filter((a) => a.unlocked).length;
  const sorted = [...items].sort((a, b) => Number(b.unlocked) - Number(a.unlocked) || b.progress / b.target - a.progress / a.target);
  return (
    <div>
      <div className="mb-3 flex items-center gap-3">
        <div className="progress-bar flex-1"><div className="progress-bar-fill" style={{ width: `${(done / items.length) * 100}%` }} /></div>
        <span className="text-sm font-bold">{done}/{items.length}</span>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {sorted.map((a) => {
          const pct = Math.min(100, (a.progress / a.target) * 100);
          return (
            <div key={a.id} className={`upgrade-card ${a.unlocked ? "" : ""}`} style={a.unlocked ? { borderColor: "hsl(46 100% 62% / 0.45)" } : undefined}>
              <div className="flex items-center gap-2">
                {a.unlocked ? <Award className="h-4 w-4 text-launch-400" /> : <Lock className="h-4 w-4 text-muted-foreground" />}
                <span className="text-sm font-bold">{t(`achievements.items.${a.id}.name`)}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{t(`achievements.items.${a.id}.desc`, { target: formatNumber(a.target, 0) })}</p>
              {!a.unlocked && (
                <div className="progress-bar mt-2"><div className="progress-bar-fill" style={{ width: `${pct}%` }} /></div>
              )}
              {a.reward > 0 && <p className="mt-1 text-[11px] text-muted-foreground">{t("achievements.reward", { amount: formatNumber(a.reward, 0) })}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ prestige */
export function PrestigePanel({ prestige, total, onPrestige, runningCampaigns = 0 }) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!prestige) return null;
  const gain = prestige.available_gain;
  const nextMult = (1 + (prestige.points + gain) * prestige.bonus_per_point).toFixed(1);
  const pct = Math.min(100, (Math.log10(Math.max(1, total)) / Math.log10(prestige.min_total)) * 100);
  return (
    <div className="space-y-3">
      <div className="upgrade-card" style={{ borderColor: "hsl(255 100% 72% / 0.4)" }}>
        <div className="flex items-center gap-2">
          <Crown className="h-5 w-5 text-ultraviolet-300" />
          <h3 className="font-display text-lg font-bold">{t("prestige.title")}</h3>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{t("prestige.explain", { pct: Math.round(prestige.bonus_per_point * 100) })}</p>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <Stat label={t("prestige.points")} value={prestige.points} />
          <Stat label={t("prestige.multiplier")} value={`×${Number(prestige.multiplier).toFixed(1)}`} />
          <Stat label={t("prestige.count")} value={prestige.total_prestiges} />
        </div>
      </div>

      {gain > 0 ? (
        <div className="upgrade-card text-center">
          <p className="font-display text-lg font-bold">{t("prestige.available", { points: gain, mult: nextMult })}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("prestige.warning")}</p>
          {runningCampaigns > 0 && <p className="mt-1 text-xs font-semibold text-signal-300">{t("prestige.campaignsWarning", { count: runningCampaigns })}</p>}
          <div className="mt-3 flex justify-center gap-2">
            {confirming ? (
              <>
                <button className="game-btn game-btn--ghost" onClick={() => setConfirming(false)}>{t("common.cancel")}</button>
                <button
                  className="game-btn game-btn--prestige"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await onPrestige();
                    setBusy(false);
                    setConfirming(false);
                  }}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("prestige.confirm")}
                </button>
              </>
            ) : (
              <button className="game-btn game-btn--prestige" onClick={() => setConfirming(true)}>
                <RotateCcw className="h-4 w-4" /> {t("prestige.button")}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="upgrade-card">
          <p className="text-sm">
            {prestige.points === 0 ? t("prestige.lockedFirst", { amount: formatNumber(prestige.min_total, 0) }) : t("prestige.lockedNext")}
          </p>
          {prestige.points === 0 && (
            <div className="progress-bar mt-2"><div className="progress-bar-fill" style={{ width: `${pct}%`, background: "#A285FF" }} /></div>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-xl bg-background/60 p-2">
      <div className="font-display text-xl font-extrabold">{value}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  );
}

/* ------------------------------------------------------------ leaderboard */
export function LeaderboardPanel({ me }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState(null);
  const [rank, setRank] = useState(null);
  useEffect(() => {
    api.get("/leaderboard?page=1&limit=25").then((r) => setRows(r.data.players)).catch(() => setRows([]));
    if (me && !me.is_guest) api.get("/profile").then((r) => setRank(r.data.rank)).catch(() => {});
  }, [me]);
  if (!rows) return <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-primary" />;
  const medal = ["#FFD23F", "#CCC7F0", "#FF8FB1"];
  return (
    <div>
      {me?.is_guest ? (
        <p className="game-banner mb-3">{t("leaderboardPanel.guest")}</p>
      ) : (
        rank && <p className="mb-3 font-display text-lg font-bold">{t("leaderboardPanel.yourRank", { rank })}</p>
      )}
      {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("leaderboardPanel.empty")}</p>}
      <ol className="space-y-1">
        {rows.map((p) => (
          <li key={p.rank} className={`flex items-center gap-3 rounded-xl px-2 py-2 text-sm ${p.username === me?.username ? "bg-primary/15" : "odd:bg-background/40"}`}>
            <span className="w-7 text-right font-mono">
              {p.rank <= 3 ? <Trophy className="ml-auto h-4 w-4" style={{ color: medal[p.rank - 1] }} /> : p.rank}
            </span>
            {p.avatar_url ? <img src={p.avatar_url} alt="" className="h-7 w-7 rounded-full" loading="lazy" /> : <span className="grid h-7 w-7 place-items-center rounded-full bg-muted"><Building2 className="h-3.5 w-3.5" /></span>}
            <span className="flex-1 truncate font-semibold">{p.username}</span>
            {p.prestige_points > 0 && <span className="text-xs font-bold text-ultraviolet-300">★{p.prestige_points}</span>}
            <span className="font-mono">{formatNumber(p.total_users_generated)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------ transfers */
export function TransferPanel({ users, onDone }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState(null);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api.get("/transfer/status").then((r) => setStatus(r.data)).catch(() => {});
  useEffect(() => {
    load();
  }, []);
  const send = async () => {
    const n = Number(amount);
    if (!to.trim()) return toast.error(t("game.transfer.errors.recipientRequired"));
    if (!Number.isFinite(n) || n <= 0) return toast.error(t("game.transfer.errors.invalidAmount"));
    if (users < n) return toast.error(t("game.transfer.errors.notEnoughUsers"));
    setBusy(true);
    try {
      const { data } = await api.post("/transfer/send", { recipient_username: to.trim(), amount: n });
      toast.success(t("game.transfer.success", { sent: formatNumber(data.amount_sent), recipient: data.recipient_username, received: formatNumber(data.amount_received) }));
      setTo("");
      setAmount("");
      load();
      onDone && onDone();
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || t("game.transfer.errors.failed"));
    } finally {
      setBusy(false);
    }
  };
  if (!status) return <Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-primary" />;
  const input = "h-11 w-full rounded-xl border border-border bg-background/60 px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary";
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("game.transfer.intro")}</p>
      <label className="block text-xs font-semibold">{t("game.transfer.recipient")}
        <input className={`${input} mt-1`} value={to} onChange={(e) => setTo(e.target.value)} placeholder={t("game.transfer.recipientPlaceholder")} />
      </label>
      <label className="block text-xs font-semibold">{t("game.transfer.amount")}
        <input className={`${input} mt-1`} type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t("game.transfer.amountPlaceholder")} />
      </label>
      <button className="game-btn game-btn--primary w-full" onClick={send} disabled={busy || !status.can_send}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><SendHorizontal className="h-4 w-4" />{t("game.transfer.submit")}</>}
      </button>
      <div className="space-y-1 text-xs text-muted-foreground">
        <div>{t("game.transfer.fee", { percent: status.fee_percent })}</div>
        <div>{t("game.transfer.remainingLimit", { remaining: formatNumber(status.remaining_in_window), limit: formatNumber(status.window_limit) })}</div>
        {!status.can_send && <div className="text-signal-300">{t("game.transfer.levelRequiredWarning", { level: status.min_level_required })}</div>}
      </div>
    </div>
  );
}
