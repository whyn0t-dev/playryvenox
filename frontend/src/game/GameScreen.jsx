import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import {
  Bot, Building2, Crown, Gift, Loader2, MousePointer, ShoppingCart, SendHorizontal, Trophy, User, Users, Award, Volume2, VolumeX, Zap,
} from "lucide-react";
import { Button } from "../components/ui/button";
import DailyBonus from "../components/DailyBonus";
import { useAuth } from "../contexts/AuthContext";
import { api } from "../lib/api";
import { IS_CRAZYGAMES, capabilities, happytime, showCrazyGamesLogin, showRewardedAd } from "../platform/platform";
import useGameEngine from "./useGameEngine";
import { AchievementsPanel, LeaderboardPanel, PrestigePanel, TransferPanel, UpgradesPanel } from "./Panels";
import { formatDuration, formatNumber, formatRate } from "./format";

// Heavy screens (three.js) are only downloaded when opened: keeps the
// initial download small, which portals measure.
const BasePage = lazy(() => import("../pages/BasePage"));
const ProfilePage = lazy(() => import("../pages/ProfilePage"));

export default function GameScreen({ soundEnabled, toggleSound }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const engine = useGameEngine();
  const { state, displayUsers, loading } = engine;
  const [tab, setTab] = useState("upgrades");
  const [achKey, setAchKey] = useState(0);

  const tabs = [
    { id: "upgrades", icon: ShoppingCart, label: t("tabs.upgrades") },
    { id: "achievements", icon: Award, label: t("tabs.achievements") },
    { id: "prestige", icon: Crown, label: t("tabs.prestige"), badge: state?.prestige?.available_gain > 0 },
    { id: "leaderboard", icon: Trophy, label: t("tabs.leaderboard") },
    ...(user && !user.is_guest ? [{ id: "transfer", icon: SendHorizontal, label: t("tabs.transfer") }] : []),
    ...(IS_CRAZYGAMES
      ? [
          { id: "base", icon: Building2, label: t("tabs.base") },
          { id: "profile", icon: User, label: t("tabs.profile") },
        ]
      : []),
  ];

  if (loading && !state) {
    return (
      <div className="flex h-full min-h-[60vh] items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-10 w-10 animate-spin text-primary" />
          <p className="text-muted-foreground">{t("game.loading")}</p>
        </div>
      </div>
    );
  }
  if (!state) {
    return (
      <div className="flex h-full min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
        <p>{t("game.errors.syncFailed")}</p>
        <Button onClick={() => engine.refresh()}>{t("common.retry")}</Button>
      </div>
    );
  }

  const fullWidthTab = tab === "base" || tab === "profile";

  return (
    <div className="game-shell" data-testid="game-page">
      {/* ------------------------------------------------ HUD */}
      <header className="game-hud">
        <div className="flex min-w-0 items-center gap-2">
          {user?.avatar_url ? (
            <img src={user.avatar_url} alt="" className="h-8 w-8 rounded-full" />
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/20 text-primary">
              <User className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm font-semibold">{user?.username}</div>
            <div className="text-[11px] text-muted-foreground">
              {t("game.level")} {state.level}
              {state.prestige?.points > 0 && <span className="ml-1 text-fuchsia-300">★{state.prestige.points}</span>}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 sm:gap-4">
          <HudStat icon={Users} value={formatNumber(displayUsers)} label={t("game.stats.currentUsers")} glow />
          <HudStat icon={MousePointer} value={`+${formatRate(state.click_power)}`} label={t("game.stats.clickPower")} className="text-cyan-300" />
          <HudStat icon={Bot} value={`+${formatRate(state.passive_income)}/s`} label={t("game.stats.passiveIncome")} className="text-emerald-300" />
          {toggleSound && (
            <button onClick={toggleSound} className="rounded-md p-2 hover:bg-muted" aria-label={t("common.sound")}>
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
          )}
        </div>
      </header>

      {user?.is_guest && <GuestBanner />}

      {/* ------------------------------------------------ body */}
      <div className={`game-body ${fullWidthTab ? "game-body--full" : ""}`}>
        {!fullWidthTab && (
          <section className="game-clicker">
            <Clicker engine={engine} displayUsers={displayUsers} />
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <DailyBonus
                onClaim={() => {
                  engine.refresh();
                  setAchKey((k) => k + 1);
                }}
              />
              {capabilities.rewardedAds && <BoostButton onReward={engine.applyServerUsers} />}
            </div>
          </section>
        )}

        <section className="game-panel">
          <nav className="game-tabs" role="tablist">
            {tabs.map(({ id, icon: Icon, label, badge }) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`game-tab ${tab === id ? "game-tab--active" : ""}`}
              >
                <Icon className="h-4 w-4" />
                <span className="hidden sm:inline">{label}</span>
                {badge && <span className="ml-1 h-2 w-2 rounded-full bg-fuchsia-400" />}
              </button>
            ))}
          </nav>
          <div className="game-panel-content">
            {tab === "upgrades" && (
              <UpgradesPanel upgrades={state.upgrades} users={displayUsers} buying={engine.buying} onBuy={engine.buyUpgrade} />
            )}
            {tab === "achievements" && <AchievementsPanel refreshKey={achKey + (state.total_clicks > 0 ? 1 : 0)} />}
            {tab === "prestige" && (
              <PrestigePanel prestige={state.prestige} total={state.total_users_generated} onPrestige={engine.prestige} />
            )}
            {tab === "leaderboard" && <LeaderboardPanel me={user} />}
            {tab === "transfer" && <TransferPanel users={displayUsers} onDone={engine.refresh} />}
            {(tab === "base" || tab === "profile") && (
              <Suspense fallback={<Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-primary" />}>
                {tab === "base" ? <BasePage embedded /> : <ProfilePage embedded />}
              </Suspense>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function HudStat({ icon: Icon, value, label, className = "", glow }) {
  return (
    <div className="text-right" title={label}>
      <div className={`flex items-center justify-end gap-1 font-mono text-sm font-bold sm:text-base ${glow ? "text-glow" : ""} ${className}`}>
        <Icon className="h-3.5 w-3.5 opacity-70" />
        {value}
      </div>
      <div className="hidden text-[10px] text-muted-foreground md:block">{label}</div>
    </div>
  );
}

function Clicker({ engine, displayUsers }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const [floats, setFloats] = useState([]);
  const [bump, setBump] = useState(false);
  const idRef = useRef(0);

  const onClick = useCallback(
    (e) => {
      const gained = engine.click();
      const rect = ref.current?.getBoundingClientRect();
      const x = e && e.clientX && rect ? e.clientX - rect.left : (rect?.width || 160) / 2;
      const y = e && e.clientY && rect ? e.clientY - rect.top : (rect?.height || 160) / 2;
      const id = idRef.current++;
      setFloats((f) => [...f.slice(-12), { id, x, y, value: gained }]);
      setTimeout(() => setFloats((f) => f.filter((p) => p.id !== id)), 700);
      setBump(true);
      setTimeout(() => setBump(false), 120);
    },
    [engine]
  );

  // Space / Enter also click (ignored while typing in a field)
  useEffect(() => {
    const onKey = (e) => {
      if (e.repeat || !["Space", "Enter"].includes(e.code)) return;
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (["input", "textarea", "select", "button"].includes(tag)) return;
      e.preventDefault();
      onClick(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClick]);

  return (
    <div className="flex flex-col items-center">
      <div className={`counter-display text-glow-strong text-4xl sm:text-5xl lg:text-6xl ${bump ? "counter-bump" : ""}`} data-testid="main-user-counter">
        {formatNumber(displayUsers)}
      </div>
      <div className="mb-4 text-sm text-muted-foreground">{t("game.users")}</div>
      <div className="relative" ref={ref}>
        <button
          onPointerDown={(e) => {
            e.preventDefault(); // instant on touch, no 300ms delay / double-tap zoom
            onClick(e);
          }}
          className="clicker-button no-select glow-pulse touch-manipulation"
          data-testid="launch-campaign-btn"
          aria-label={`${t("game.clicker.launch")} ${t("game.clicker.campaign")}`}
        >
          <Zap className="mb-1 h-10 w-10 text-primary-foreground sm:h-12 sm:w-12" />
          <span className="text-xs font-bold tracking-wide text-primary-foreground sm:text-sm">{t("game.clicker.launch")}</span>
          <span className="text-xs font-bold tracking-wide text-primary-foreground sm:text-sm">{t("game.clicker.campaign")}</span>
        </button>
        {floats.map((f) => (
          <div
            key={f.id}
            className="float-up pointer-events-none absolute font-mono text-xl font-bold text-primary"
            style={{ left: f.x, top: f.y, transform: "translate(-50%, -50%)" }}
          >
            +{formatRate(f.value)}
          </div>
        ))}
      </div>
    </div>
  );
}

function BoostButton({ onReward }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState(null);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.get("/ads/boost").then((r) => {
      setStatus(r.data);
      setWait(r.data.seconds_until_available);
    }).catch(() => {});
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (wait <= 0) return;
    const id = setInterval(() => setWait((w) => (w <= 1 ? (load(), 0) : w - 1)), 1000);
    return () => clearInterval(id);
  }, [wait, load]);

  if (!status) return null;
  const go = async () => {
    setBusy(true);
    const watched = await showRewardedAd();
    if (!watched) {
      // no reward when the ad failed or was not available
      toast.error(t("ads.unavailable"));
      setBusy(false);
      return;
    }
    try {
      const { data } = await api.post("/ads/boost");
      toast.success(t("ads.boostDone", { amount: formatNumber(data.reward) }));
      happytime();
      onReward && onReward(data.current_users);
      setWait(data.cooldown_seconds);
    } catch (e) {
      load();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      onClick={go}
      disabled={busy || wait > 0}
      className="h-9 gap-2 bg-gradient-to-r from-amber-400 to-orange-500 font-bold text-black hover:opacity-90"
      data-testid="ad-boost-btn"
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gift className="h-4 w-4" />}
      {wait > 0 ? t("ads.boostWait", { time: formatDuration(wait) }) : t("ads.boostButton", { amount: formatNumber(status.next_reward) })}
    </Button>
  );
}

function GuestBanner() {
  const { t } = useTranslation();
  if (IS_CRAZYGAMES) {
    return (
      <div className="game-banner">
        <span>{t("guest.crazygames")}</span>
        <Button size="sm" variant="outline" onClick={() => showCrazyGamesLogin()}>
          {t("guest.crazygamesButton")}
        </Button>
      </div>
    );
  }
  return (
    <div className="game-banner">
      <span>{t("guest.web")}</span>
      <a href="/register" className="text-sm font-semibold text-primary underline">
        {t("guest.webButton")}
      </a>
    </div>
  );
}
