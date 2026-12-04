import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import {
  Award, Bot, ChevronUp, Crown, Loader2, Lock, MousePointer, RotateCcw, SendHorizontal, Trophy,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { api } from "../lib/api";
import { formatApiErrorDetail } from "../contexts/AuthContext";
import { formatCost, formatNumber } from "./format";

/* ------------------------------------------------------------ upgrades */
export function UpgradesPanel({ upgrades, users, buying, onBuy }) {
  const { t } = useTranslation();
  const groups = [
    {
      type: "click", icon: MousePointer, title: t("game.upgrades.clickPower"),
      heading: "text-cyan-300", card: "border-cyan-500/20 bg-cyan-500/5 border-l-cyan-400",
    },
    {
      type: "passive", icon: Bot, title: t("game.upgrades.passiveIncome"),
      heading: "text-emerald-300", card: "border-emerald-500/20 bg-emerald-500/5 border-l-emerald-400",
    },
  ];
  return (
    <div className="space-y-4">
      {groups.map(({ type, icon: Icon, title, heading, card }) => (
        <section key={type}>
          <h3 className={`mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider ${heading}`}>
            <Icon className="h-3.5 w-3.5" /> {title}
          </h3>
          <div className="space-y-2">
            {(upgrades || [])
              .filter((u) => u.type === type)
              .map((u) => {
                const affordable = users >= u.cost;
                return (
                  <div
                    key={u.id}
                    className={`upgrade-card flex items-center gap-3 rounded-lg border ${card} ${affordable ? "can-afford" : ""}`}
                    style={{ borderLeftWidth: 3 }}
                    data-testid={`upgrade-${u.id}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{t(`upgrades.items.${u.id}.name`, u.name)}</span>
                        {u.level > 0 && (
                          <span className="level-badge flex items-center gap-0.5 text-xs">
                            <ChevronUp className="h-3 w-3" />
                            {u.level}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {type === "click"
                          ? t("upgrades.effectClick", { n: u.effect })
                          : t("upgrades.effectPassive", { n: u.effect })}
                      </div>
                    </div>
                    <Button
                      onClick={() => onBuy(u)}
                      disabled={!affordable || !!buying}
                      className={`h-9 min-w-[88px] rounded-sm px-3 text-xs font-bold text-black disabled:opacity-30 ${
                        type === "click" ? "bg-cyan-400 hover:bg-cyan-300" : "bg-emerald-400 hover:bg-emerald-300"
                      }`}
                      data-testid={`buy-${u.id}-btn`}
                    >
                      {buying === u.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : formatCost(u.cost)}
                    </Button>
                  </div>
                );
              })}
          </div>
        </section>
      ))}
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
  return (
    <div>
      <p className="mb-3 text-sm text-muted-foreground">{t("achievements.progress", { done, total: items.length })}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {items.map((a) => {
          const pct = Math.min(100, (a.progress / a.target) * 100);
          return (
            <div
              key={a.id}
              className={`rounded-lg border p-3 ${a.unlocked ? "border-yellow-400/40 bg-yellow-400/10" : "border-border bg-background/40"}`}
            >
              <div className="flex items-center gap-2">
                {a.unlocked ? <Award className="h-4 w-4 text-yellow-400" /> : <Lock className="h-4 w-4 text-muted-foreground" />}
                <span className="text-sm font-semibold">{t(`achievements.items.${a.id}.name`)}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(`achievements.items.${a.id}.desc`, { target: formatNumber(a.target, 0) })}
              </p>
              {!a.unlocked && (
                <div className="mt-2 h-1.5 overflow-hidden rounded bg-muted">
                  <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                </div>
              )}
              {a.reward > 0 && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t("achievements.reward", { amount: formatNumber(a.reward, 0) })}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ prestige */
export function PrestigePanel({ prestige, total, onPrestige }) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!prestige) return null;
  const gain = prestige.available_gain;
  const nextMult = (1 + (prestige.points + gain) * prestige.bonus_per_point).toFixed(1);
  const pct = Math.min(100, (total / prestige.min_total) * 100);
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/5 p-4">
        <div className="flex items-center gap-2 text-fuchsia-300">
          <Crown className="h-5 w-5" />
          <span className="font-bold">{t("prestige.title")}</span>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">{t("prestige.explain", { pct: Math.round(prestige.bonus_per_point * 100) })}</p>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <Stat label={t("prestige.points")} value={prestige.points} />
          <Stat label={t("prestige.multiplier")} value={`×${prestige.multiplier}`} />
          <Stat label={t("prestige.count")} value={prestige.total_prestiges} />
        </div>
      </div>

      {gain > 0 ? (
        <div className="rounded-xl border border-border p-4 text-center">
          <p className="text-sm">{t("prestige.available", { points: gain, mult: nextMult })}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("prestige.warning")}</p>
          {confirming ? (
            <div className="mt-3 flex justify-center gap-2">
              <Button variant="outline" onClick={() => setConfirming(false)}>{t("common.cancel")}</Button>
              <Button
                className="bg-fuchsia-500 text-white hover:bg-fuchsia-400"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await onPrestige();
                  setBusy(false);
                  setConfirming(false);
                }}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("prestige.confirm")}
              </Button>
            </div>
          ) : (
            <Button className="mt-3 bg-fuchsia-500 text-white hover:bg-fuchsia-400" onClick={() => setConfirming(true)}>
              <RotateCcw className="mr-2 h-4 w-4" /> {t("prestige.button")}
            </Button>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-border p-4">
          <p className="text-sm">
            {prestige.points === 0
              ? t("prestige.lockedFirst", { amount: formatNumber(prestige.min_total, 0) })
              : t("prestige.lockedNext")}
          </p>
          {prestige.points === 0 && (
            <div className="mt-2 h-2 overflow-hidden rounded bg-muted">
              <div className="h-full bg-fuchsia-500" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-lg bg-background/50 p-2">
      <div className="text-lg font-bold">{value}</div>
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
  return (
    <div>
      {me?.is_guest ? (
        <p className="mb-3 rounded-md border border-yellow-500/30 bg-yellow-500/10 p-2 text-xs">{t("leaderboardPanel.guest")}</p>
      ) : (
        rank && <p className="mb-3 text-sm">{t("leaderboardPanel.yourRank", { rank })}</p>
      )}
      <ol className="space-y-1">
        {rows.map((p) => (
          <li
            key={p.rank}
            className={`flex items-center gap-3 rounded-md px-2 py-1.5 text-sm ${p.username === me?.username ? "bg-primary/15" : "odd:bg-background/40"}`}
          >
            <span className="w-7 text-right font-mono text-muted-foreground">{p.rank <= 3 ? <Trophy className={`ml-auto h-4 w-4 ${["text-yellow-400", "text-slate-300", "text-amber-600"][p.rank - 1]}`} /> : p.rank}</span>
            {p.avatar_url ? (
              <img src={p.avatar_url} alt="" className="h-6 w-6 rounded-full" loading="lazy" />
            ) : (
              <span className="h-6 w-6 rounded-full bg-muted" />
            )}
            <span className="flex-1 truncate">{p.username}</span>
            {p.prestige_points > 0 && <span className="text-xs text-fuchsia-300">★{p.prestige_points}</span>}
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
      toast.success(
        t("game.transfer.success", {
          sent: formatNumber(data.amount_sent),
          recipient: data.recipient_username,
          received: formatNumber(data.amount_received),
        })
      );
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
  const input = "h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary";
  return (
    <div className="space-y-3">
      <input className={input} value={to} onChange={(e) => setTo(e.target.value)} placeholder={t("game.transfer.recipientPlaceholder")} />
      <input className={input} type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t("game.transfer.amountPlaceholder")} />
      <Button className="w-full" onClick={send} disabled={busy || !status.can_send}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><SendHorizontal className="mr-2 h-4 w-4" />{t("game.transfer.submit")}</>}
      </Button>
      <div className="space-y-1 text-xs text-muted-foreground">
        <div>{t("game.transfer.fee", { percent: status.fee_percent })}</div>
        <div>{t("game.transfer.remainingLimit", { remaining: formatNumber(status.remaining_in_window), limit: formatNumber(status.window_limit) })}</div>
        {!status.can_send && <div className="text-red-400">{t("game.transfer.levelRequiredWarning", { level: status.min_level_required })}</div>}
      </div>
    </div>
  );
}

