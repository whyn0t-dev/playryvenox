import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import {
  Award, Briefcase, Building2, Crown, Flame, Gift, Globe2, Loader2, Megaphone, Music, Radio, ShoppingCart, SendHorizontal, TrendingUp, Trophy, User, Volume2, VolumeX,
} from "lucide-react";
import DailyBonus from "../components/DailyBonus";
import GameLoader from "../components/GameLoader";
import { useAuth } from "../contexts/AuthContext";
import { api } from "../lib/api";
import { IS_CRAZYGAMES, capabilities, happytime, onAdStateChange, onPlatformMuteChange, showCrazyGamesLogin, showRewardedAd } from "../platform/platform";
import useGameEngine from "./useGameEngine";
import { AchievementsPanel, LeaderboardPanel, PrestigePanel, TransferPanel, UpgradesPanel } from "./Panels";
import AcquisitionsPanel from "./AcquisitionsPanel";
import CampaignsPanel from "./CampaignsPanel";
import OfficeScene from "./OfficeScene";
import CoachHand, { finishTutorial, tutorialDone } from "./CoachHand";
import ExpansionPanel from "./ExpansionPanel";
import FundingPanel from "./FundingPanel";
import { STAGES, stageFor } from "./stages";

const STAGE_FLOOR = STAGES.map((x) => x.at);
import { setSfxEnabled, sfx } from "./sfx";
import { setMusicBlocked, setMusicEnabled, setMusicIntensity } from "./music";
import { bump, burst, confetti } from "./fx";
import { formatDuration, formatNumber, formatRate } from "./format";

// The profile screen is only downloaded when opened.
const ProfilePage = lazy(() => import("../pages/ProfilePage"));

/** Remounted when the player changes (e.g. a cached guest becomes their CrazyGames account). */
export default function GameScreen(props) {
  const { user } = useAuth();
  return <GameScreenInner key={user?.id || "none"} {...props} />;
}

function GameScreenInner({ soundEnabled, toggleSound }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const engine = useGameEngine();
  const { state, displayUsers, loading } = engine;
  const [tab, setTab] = useState("upgrades");
  const [achKey, setAchKey] = useState(0);

  // sound effects follow the sound toggle, and are muted during ads and when
  // CrazyGames asks the game to mute (game.settings.muteAudio)
  const [musicOn, toggleMusic] = useMusicSetting();
  useEffect(() => {
    let adPlaying = false;
    let platformMuted = false;
    const apply = () => {
      setSfxEnabled(soundEnabled && !adPlaying && !platformMuted);
      setMusicBlocked(adPlaying || platformMuted);
    };
    apply();
    const offAd = onAdStateChange((playing) => {
      adPlaying = playing;
      apply();
    });
    const offMute = onPlatformMuteChange((muted) => {
      platformMuted = muted;
      apply();
    });
    return () => {
      offAd && offAd();
      offMute();
    };
  }, [soundEnabled]);

  const anyAffordable = (state?.upgrades || []).some((u) => displayUsers >= u.cost);
  const campaignsReady = useCampaignsReady(state?.campaigns);
  // Tabs appear as the company grows (lifetime users), so a new player only
  // sees what matters in the first minutes. Lifetime total survives prestige.
  const total = state?.total_users_generated || 0;
  const allTabs = [
    { id: "upgrades", icon: ShoppingCart, label: t("tabs.upgrades"), dot: anyAffordable && tab !== "upgrades", at: 0 },
    { id: "campaigns", icon: Radio, label: t("tabs.campaigns"), dot: campaignsReady && tab !== "campaigns", at: TAB_UNLOCKS.campaigns },
    { id: "funding", icon: TrendingUp, label: t("tabs.funding"), at: TAB_UNLOCKS.funding },
    { id: "acquisitions", icon: Briefcase, label: t("tabs.acquisitions"), at: TAB_UNLOCKS.acquisitions },
    { id: "expansion", icon: Globe2, label: t("tabs.expansion"), at: TAB_UNLOCKS.expansion },
    { id: "achievements", icon: Award, label: t("tabs.achievements"), at: TAB_UNLOCKS.achievements },
    { id: "prestige", icon: Crown, label: t("tabs.prestige"), dot: state?.prestige?.available_gain > 0, at: (state?.prestige?.total_prestiges || 0) > 0 ? 0 : TAB_UNLOCKS.prestige },
    { id: "leaderboard", icon: Trophy, label: t("tabs.leaderboard"), at: TAB_UNLOCKS.leaderboard },
    ...(user && !user.is_guest ? [{ id: "transfer", icon: SendHorizontal, label: t("tabs.transfer"), at: TAB_UNLOCKS.transfer }] : []),
    ...(IS_CRAZYGAMES ? [{ id: "profile", icon: User, label: t("tabs.profile"), at: 0 }] : []),
  ];
  const tabs = useTabUnlocks(allTabs.filter((x) => total >= x.at), !!state, tab);
  const [tapped, setTapped] = useState(false);
  const coach = useTutorial({ state, tab, tabs, users: displayUsers, tapped });

  if (loading && !state) {
    return (
      <GameLoader />
    );
  }
  if (!state) {
    return (
      <div className="flex h-full min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
        <p>{t("game.errors.syncFailed")}</p>
        <button className="game-btn game-btn--primary" onClick={() => engine.refresh()}>{t("common.retry")}</button>
      </div>
    );
  }

  const fullWidthTab = tab === "profile";

  return (
    <div className="game-shell" data-testid="game-page">
      <header className="game-hud">
        <div className="flex min-w-0 items-center gap-2">
          {user?.avatar_url ? (
            <img src={user.avatar_url} alt="" className="h-9 w-9 rounded-full" />
          ) : (
            <div className="grid h-9 w-9 place-items-center rounded-full bg-primary text-primary-foreground">
              <Building2 className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm font-bold">{user?.username}</div>
            <div className="text-[11px] text-muted-foreground">
              {t("game.level")} {state.level}
              {state.prestige?.points > 0 && <span className="ml-1 font-bold text-ultraviolet-300">★{state.prestige.points}</span>}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3 sm:gap-5">
          <HudStat value={`+${formatRate(state.click_power)}`} label={t("hud.perClick")} kind="click" />
          <HudStat value={`+${formatRate(state.passive_income)}/s`} label={t("hud.perSecond")} kind="passive" />
          {IS_CRAZYGAMES && <LanguageToggle />}
          <button
            onClick={toggleMusic}
            className={`rounded-lg p-2 hover:bg-muted ${musicOn ? "" : "opacity-50"}`}
            aria-label={musicOn ? t("common.musicOff") : t("common.musicOn")}
            aria-pressed={musicOn}
            data-testid="music-toggle"
          >
            <Music className="h-4 w-4" />
          </button>
          {toggleSound && (
            <button onClick={toggleSound} className="rounded-lg p-2 hover:bg-muted" aria-label={soundEnabled ? t("common.soundOff") : t("common.soundOn")}>
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
          )}
        </div>
      </header>

      {user?.is_guest && <GuestBanner />}

      <div className={`game-body ${fullWidthTab ? "game-body--full" : ""}`}>
        {!fullWidthTab && (
          <CompanyColumn engine={engine} onReward={() => setAchKey((k) => k + 1)} onTap={() => setTapped(true)} />
        )}

        <section className="game-panel">
          <nav className="game-tabs" role="tablist">
            {tabs.map(({ id, icon: Icon, label, dot, isNew }) => (
              <button key={id} role="tab" data-tab={id} aria-selected={tab === id} onClick={() => setTab(id)} className={`game-tab ${tab === id ? "game-tab--active" : ""}`}>
                <Icon className="h-4 w-4" />
                <span className="hidden sm:inline">{label}</span>
                {isNew ? <span className="game-tab__new">{t("tabs.new")}</span> : dot && <span className="game-tab__dot" />}
              </button>
            ))}
          </nav>
          <div className="game-panel-content">
            {tab === "upgrades" && (
              <UpgradesPanel upgrades={state.upgrades} users={displayUsers} buying={engine.buying} onBuy={engine.buyUpgrade} growth={state.economy?.cost_growth} />
            )}
            {tab === "campaigns" && <CampaignsPanel engine={engine} users={displayUsers} />}
            {tab === "acquisitions" && <AcquisitionsPanel engine={engine} users={displayUsers} />}
            {tab === "expansion" && <ExpansionPanel engine={engine} users={displayUsers} />}
            {tab === "funding" && <FundingPanel engine={engine} />}
            {tab === "achievements" && <AchievementsPanel refreshKey={achKey} />}
            {tab === "prestige" && (
              <PrestigePanel prestige={state.prestige} total={state.total_users_generated} onPrestige={engine.prestige} runningCampaigns={Math.max(0, (state.campaigns?.running || 0) - (state.campaigns?.ready || 0))} />
            )}
            {tab === "leaderboard" && <LeaderboardPanel me={user} />}
            {tab === "transfer" && <TransferPanel users={displayUsers} onDone={engine.refresh} />}
            {fullWidthTab && (
              <Suspense fallback={<Loader2 className="mx-auto mt-8 h-6 w-6 animate-spin text-primary" />}>
                <ProfilePage embedded />
              </Suspense>
            )}
          </div>
        </section>
      </div>

      {coach.step && !engine.welcomeBack && <CoachHand selector={coach.step.selector} label={coach.step.label} onSkip={coach.skip} />}
      {engine.welcomeBack && <WelcomeBack data={engine.welcomeBack} engine={engine} />}
      {IS_CRAZYGAMES && <LegalNotice />}
    </div>
  );
}

/**
 * Played tutorial: tap the button → hire a first helper → launch a first
 * campaign. Each step ends by doing it; "skip" ends it all.
 */
function useTutorial({ state, tab, tabs, users, tapped }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(() => tutorialDone());
  const skip = useCallback(() => {
    finishTutorial();
    setDone(true);
  }, []);
  const campaignsRunning = state?.campaigns?.running || 0;
  useEffect(() => {
    if (!done && campaignsRunning > 0) skip(); // last step reached
  }, [done, campaignsRunning, skip]);

  let step = null;
  if (!done && state) {
    const upgrades = state.upgrades || [];
    const owned = upgrades.some((u) => u.level > 0);
    const firstAffordable = upgrades.find((u) => u.type !== "synergy" && users >= u.cost);
    const hasCampaigns = tabs.some((x) => x.id === "campaigns");
    if (!tapped && (state.total_clicks || 0) < 3) {
      step = { selector: "[data-testid='launch-campaign-btn']", label: t("coach.tap") };
    } else if (!owned && firstAffordable) {
      step =
        tab === "upgrades"
          ? { selector: `[data-testid='buy-${firstAffordable.id}-btn']`, label: t("coach.buy") }
          : { selector: "[data-tab='upgrades']", label: t("coach.openUpgrades") };
    } else if (owned && hasCampaigns && campaignsRunning === 0) {
      step =
        tab === "campaigns"
          ? { selector: "[data-testid='launch-social_post-btn']:not([disabled])", label: t("coach.campaign") }
          : { selector: "[data-tab='campaigns']", label: t("coach.openCampaigns") };
    }
  }
  return { step, skip };
}

/** Lifetime users needed before each tab shows up. */
const TAB_UNLOCKS = {
  achievements: 1,
  campaigns: 250,
  leaderboard: 1_000,
  funding: 20_000,
  acquisitions: 50_000,
  transfer: 1_000_000,
  expansion: 5_000_000,
  prestige: 100_000_000,
};
const SEEN_KEY = "ryv_seen_tabs";

function readSeen() {
  try {
    const raw = window.localStorage.getItem(SEEN_KEY);
    return raw ? new Set(JSON.parse(raw)) : null;
  } catch (_) {
    return null;
  }
}

/**
 * Marks tabs that just appeared as "new" (badge until opened) and announces
 * them once. Tabs already visible the first time are considered seen.
 */
function useTabUnlocks(visible, ready, current) {
  const { t } = useTranslation();
  const [seen, setSeen] = useState(() => readSeen());
  const ids = visible.map((x) => x.id).join(",");

  useEffect(() => {
    if (!ready) return;
    const list = ids.split(",");
    if (seen === null) {
      setSeen(new Set(list)); // first run: nothing is "new"
      return;
    }
    const fresh = list.filter((id) => !seen.has(id) && id !== current);
    const announced = window.__ryvAnnounced || (window.__ryvAnnounced = new Set());
    fresh.forEach((id) => {
      if (announced.has(id)) return;
      announced.add(id);
      toast(t("tabs.unlocked", { name: t(`tabs.${id}`) }));
    });
  }, [ids, ready, seen, current, t]);

  // opening a tab marks it as seen
  useEffect(() => {
    if (!ready || seen === null || seen.has(current)) return;
    setSeen((prev) => new Set([...(prev || []), current]));
  }, [current, ready, seen]);

  useEffect(() => {
    if (seen === null) return;
    try {
      window.localStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
    } catch (_) {}
  }, [seen]);

  return visible.map((x) => ({ ...x, isNew: seen !== null && !seen.has(x.id) && x.id !== current }));
}

/** True once at least one campaign is finished (ticks locally between syncs). */
function useCampaignsReady(summary) {
  const readyAt = summary?.next_ready_in != null ? (summary._at || 0) + summary.next_ready_in * 1000 : null;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (readyAt == null) return undefined;
    const wait = readyAt - Date.now();
    if (wait <= 0) return undefined;
    const id = setTimeout(() => setTick((n) => n + 1), wait + 50);
    return () => clearTimeout(id);
  }, [readyAt]);
  if (!summary) return false;
  return summary.ready > 0 || (readyAt != null && Date.now() >= readyAt);
}

/* ------------------------------------------------------------ legal notice */
const LEGAL_BASE = "https://playryvenox.com";
const LEGAL_KEY = "ryv_legal_seen";

/** Terms & privacy links (CrazyGames build: the site footer is not shown). */
function LegalLinks() {
  const { t } = useTranslation();
  return (
    <>
      <a href={`${LEGAL_BASE}/terms`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{t("legal.terms")}</a>
      {" · "}
      <a href={`${LEGAL_BASE}/privacy-policy`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{t("legal.privacy")}</a>
    </>
  );
}

/** Shown once to new players, then the links stay at the bottom of the screen. */
function LegalNotice() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => {
    try {
      return !window.localStorage.getItem(LEGAL_KEY);
    } catch (_) {
      return true;
    }
  });
  const close = () => {
    setOpen(false);
    try {
      window.localStorage.setItem(LEGAL_KEY, "1");
    } catch (_) {}
  };
  if (!open) {
    return (
      <div className="legal-links" data-testid="legal-links">
        <LegalLinks />
      </div>
    );
  }
  return (
    <div className="legal-notice" role="note" data-testid="legal-notice">
      <span>{t("legal.notice")} <LegalLinks /></span>
      <button className="game-btn game-btn--ghost h-8 px-3 text-xs" onClick={close}>{t("legal.ok")}</button>
    </div>
  );
}

/** EN/FR switch inside the game (the CrazyGames build has no site navbar). */
function LanguageToggle() {
  const { i18n } = useTranslation();
  const next = (i18n.language || "en").startsWith("fr") ? "en" : "fr";
  return (
    <button
      onClick={() => {
        i18n.changeLanguage(next);
        try {
          window.localStorage.setItem("i18nextLng", next);
        } catch (_) {}
      }}
      className="rounded-lg px-2 py-1.5 text-xs font-bold hover:bg-muted"
      aria-label={next === "fr" ? "Passer en français" : "Switch to English"}
      data-testid="language-toggle"
    >
      {next.toUpperCase()}
    </button>
  );
}

function HudStat({ value, label, kind }) {
  return (
    <div className={`hud-stat hud-stat--${kind}`}>
      <div className="hud-stat__value">{value}</div>
      <div className="hud-stat__label">{label}</div>
    </div>
  );
}

/* ------------------------------------------------------------ company column */
function CompanyColumn({ engine, onReward, onTap }) {
  const { t } = useTranslation();
  const { state, displayUsers, frenzy } = engine;
  const { index, stage, next, progress } = stageFor(state.total_users_generated || 0);
  const levels = useUpgradeLevels(state.upgrades);
  const stageUp = useStageUp(index);
  useEffect(() => {
    setMusicIntensity(!!frenzy);
  }, [frenzy]);
  const frenzyLeft = frenzy ? Math.max(0, Math.ceil((frenzy.until - Date.now()) / 1000)) : 0;

  return (
    <section className="game-clicker">
      <OfficeScene stageIndex={index} levels={levels} frenzy={!!frenzy} />
      <ViralSpawner engine={engine} />

      <div className="company-stage">
        <div className="flex items-baseline justify-between gap-2">
          <span className="company-stage__name">{t(`stages.${stage.id}`)}</span>
          {next && <span className="company-stage__next">{t("stages.next", { name: t(`stages.${next.id}`), amount: formatNumber(next.at, 0) })}</span>}
        </div>
        <div className="progress-bar mt-1.5"><div className="progress-bar-fill" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
      </div>

      <div className="relative mt-3 text-center">
        <div className="big-counter" data-testid="main-user-counter">{formatNumber(displayUsers)}</div>
        <div className="big-counter__unit">{t("game.usersUnit")}</div>
      </div>

      <Clicker engine={engine} frenzy={!!frenzy} onTap={onTap} />
      {stageUp.show && <StageUpDialog index={index} levels={levels} onClose={stageUp.close} />}

      <div className="relative flex min-h-[2.5rem] flex-wrap items-center justify-center gap-2">
        {frenzy ? (
          <span className="frenzy-meter"><Flame className="h-4 w-4" />{t("viral.frenzyActive", { mult: frenzy.mult, seconds: frenzyLeft })}</span>
        ) : (
          <>
            <DailyBonus onClaim={() => { engine.refresh(); onReward(); }} />
            {capabilities.rewardedAds && (
              <BoostButton
                onReward={engine.applyServerUsers}
                preview={Math.max((state.passive_income || 0) * 600, (state.click_power || 1) * 100)}
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** Music on/off, remembered on this device (on by default). */
function useMusicSetting() {
  const [on, setOn] = useState(() => {
    try {
      return window.localStorage.getItem("ryv_music") !== "off";
    } catch (_) {
      return true;
    }
  });
  useEffect(() => {
    setMusicEnabled(on);
    return () => setMusicEnabled(false); // leaving the game screen stops the music
  }, [on]);
  const toggle = () =>
    setOn((v) => {
      try {
        window.localStorage.setItem("ryv_music", v ? "off" : "on");
      } catch (_) {}
      return !v;
    });
  return [on, toggle];
}

/** Celebrates a new company stage once, when it happens while playing. */
function useStageUp(index) {
  const prev = useRef(index);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (index > prev.current) {
      setShow(true);
      sfx.stageUp();
      confetti();
      happytime();
    }
    prev.current = index;
  }, [index]);
  return { show, close: () => setShow(false) };
}

function StageUpDialog({ index, levels, onClose }) {
  const { t } = useTranslation();
  const { stage } = stageFor(STAGE_FLOOR[index] ?? 0);
  useEffect(() => {
    const id = setTimeout(onClose, 5000);
    return () => clearTimeout(id);
  }, [onClose]);
  return (
    // no close on backdrop tap: players are usually tapping fast when it opens
    <div className="game-dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="stage-up-title">
      <div className="game-dialog stage-up">
        <div className="stage-up__scene">
          <OfficeScene stageIndex={index} levels={levels} centered />
        </div>
        <p className="stage-up__kicker">{t("stageUp.kicker")}</p>
        <h2 id="stage-up-title" className="font-display text-3xl font-extrabold">{t(`stages.${stage.id}`)}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("stageUp.text")}</p>
        <button className="game-btn game-btn--primary mt-4 w-full" onClick={onClose} autoFocus>{t("stageUp.cta")}</button>
      </div>
    </div>
  );
}

/** { upgrade_id: level } with a stable identity while levels don't change. */
function useUpgradeLevels(upgrades) {
  const key = (upgrades || []).map((u) => `${u.id}:${u.level}`).join(",");
  return useMemo(() => Object.fromEntries((upgrades || []).map((u) => [u.id, u.level])), [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

function Clicker({ engine, frenzy, onTap }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const [floats, setFloats] = useState([]);
  const [pressed, setPressed] = useState(false);
  const idRef = useRef(0);
  const lastBump = useRef(0);

  const onClick = useCallback(
    (e) => {
      onTap && onTap();
      const gained = engine.click();
      const rect = ref.current?.getBoundingClientRect();
      if (rect) burst(e && e.clientX ? e.clientX : rect.left + rect.width / 2, e && e.clientY ? e.clientY : rect.top + rect.height / 2, { frenzy });
      const now = performance.now();
      if (now - lastBump.current > 90) {
        lastBump.current = now;
        bump(document.querySelector("[data-testid='main-user-counter']"), 1.05);
      }
      const x = e && e.clientX && rect ? e.clientX - rect.left : (rect?.width || 200) / 2 + (Math.random() - 0.5) * 60;
      const y = e && e.clientY && rect ? e.clientY - rect.top : (rect?.height || 200) / 3;
      const id = idRef.current++;
      setFloats((f) => [...f.slice(-14), { id, x, y, value: gained, frenzy }]);
      setTimeout(() => setFloats((f) => f.filter((p) => p.id !== id)), 760);
    },
    [engine, frenzy, onTap]
  );

  useEffect(() => {
    const onKey = (e) => {
      if (e.repeat || !["Space", "Enter"].includes(e.code)) return;
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (["input", "textarea", "select", "button", "a"].includes(tag)) return;
      e.preventDefault();
      setPressed(true);
      setTimeout(() => setPressed(false), 70);
      onClick(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClick]);

  return (
    <div className="clicker-zone" ref={ref}>
      <button
        onPointerDown={(e) => {
          e.preventDefault(); // instant on touch: no 300 ms delay, no double-tap zoom
          setPressed(true);
          onClick(e);
        }}
        onPointerUp={() => setPressed(false)}
        onPointerLeave={() => setPressed(false)}
        className={`clicker-button no-select touch-manipulation ${pressed ? "is-pressed" : ""} ${frenzy ? "is-frenzy" : ""}`}
        data-testid="launch-campaign-btn"
        aria-label={t("game.clicker.aria")}
      >
        <Megaphone className="h-9 w-9" strokeWidth={2.4} />
        <span className="clicker-label">{t("game.clicker.launch")}</span>
        <span className="clicker-sub">{t("game.clicker.sub")}</span>
      </button>
      {floats.map((f) => (
        <div key={f.id} className={`float-gain ${f.frenzy ? "float-gain--frenzy" : ""}`} style={{ left: f.x, top: f.y, transform: "translate(-50%, -50%)" }}>
          +{formatRate(f.value)}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ viral moments */
function ViralSpawner({ engine }) {
  const { t } = useTranslation();
  const [bubble, setBubble] = useState(null);
  const timer = useRef(null);
  const wait = engine.state?.viral?.seconds_until_available ?? 0;
  // series B ("viral rush") halves the server cooldown: bubbles come faster too
  const rush = useRef(false);
  rush.current = (engine.state?.viral?.interval ?? 90) < 90;

  const schedule = useCallback((minDelaySec) => {
    clearTimeout(timer.current);
    // first appearance after the server cooldown, then every 1.5–4 min
    // (about every 1 min with the series B perk)
    const delay = (minDelaySec + (rush.current ? 10 + Math.random() * 40 : 45 + Math.random() * 150)) * 1000;
    timer.current = setTimeout(() => {
      if (document.visibilityState !== "visible") return schedule(10);
      setBubble({ left: 10 + Math.random() * 65, top: 15 + Math.random() * 45, id: Date.now() });
      timer.current = setTimeout(() => {
        setBubble(null);
        schedule(0);
      }, 12000);
    }, delay);
  }, []);

  useEffect(() => {
    schedule(wait);
    return () => clearTimeout(timer.current);
    // only on mount: later cooldowns are handled after each claim
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!bubble) return null;
  return (
    <button
      key={bubble.id}
      className="viral-bubble"
      style={{ left: `${bubble.left}%`, top: `${bubble.top}%` }}
      onClick={async () => {
        setBubble(null);
        clearTimeout(timer.current);
        const res = await engine.claimViral();
        schedule(res?.next_in ?? 90);
      }}
      data-testid="viral-bubble"
    >
      <Flame className="h-4 w-4" /> {t("viral.bubble")}
    </button>
  );
}

/* ------------------------------------------------------------ rewarded boost */
function BoostButton({ onReward, preview }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState(null);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.get("/ads/boost").then((r) => { setStatus(r.data); setWait(r.data.seconds_until_available); }).catch(() => {});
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
      toast.error(t("ads.unavailable")); // no reward when the ad failed
      setBusy(false);
      return;
    }
    try {
      const { data } = await api.post("/ads/boost");
      toast.success(t("ads.boostDone", { amount: formatNumber(data.reward) }));
      happytime();
      onReward && onReward(data.current_users);
      setWait(data.cooldown_seconds);
    } catch (_) {
      load();
    } finally {
      setBusy(false);
    }
  };
  return (
    <button onClick={go} disabled={busy || wait > 0} className="game-btn game-btn--prestige" data-testid="ad-boost-btn">
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gift className="h-4 w-4" />}
      {wait > 0 ? t("ads.boostWait", { time: formatDuration(wait) }) : t("ads.boostButton", { amount: formatNumber(preview ?? status.next_reward) })}
    </button>
  );
}

/* ------------------------------------------------------------ welcome back */
function WelcomeBack({ data, engine }) {
  const { t } = useTranslation();
  const welcomeLevels = useUpgradeLevels(engine.state?.upgrades);
  const [busy, setBusy] = useState(false);
  const canDouble = capabilities.rewardedAds && data.can_double;
  const double = async () => {
    setBusy(true);
    const watched = await showRewardedAd();
    if (watched) {
      try {
        const { data: r } = await api.post("/ads/offline-double");
        engine.applyServerUsers(r.current_users);
        toast.success(t("welcome.doubled", { amount: formatNumber(r.extra_reward) }));
        happytime();
      } catch (_) {}
    } else {
      toast.error(t("ads.unavailable"));
    }
    setBusy(false);
    engine.dismissWelcome();
  };
  return (
    <div className="game-dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="wb-title">
      <div className="game-dialog stage-up">
        <div className="stage-up__scene">
          <OfficeScene stageIndex={stageFor(engine.state?.total_users_generated || 0).index} levels={welcomeLevels} centered />
        </div>
        <h2 id="wb-title" className="font-display text-2xl font-extrabold">{t("welcome.title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("welcome.text")}</p>
        <div className="my-4 font-display text-4xl font-extrabold text-launch-300">+{formatNumber(data.gain)}</div>
        <p className="mb-4 text-xs text-muted-foreground">{t("welcome.cap", { hours: data.cap_hours })}</p>
        <div className="flex flex-col gap-2">
          {canDouble && (
            <button className="game-btn game-btn--prestige w-full" onClick={double} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gift className="h-4 w-4" />} {t("welcome.double")}
            </button>
          )}
          <button className="game-btn game-btn--primary w-full" onClick={engine.dismissWelcome} autoFocus>{t("welcome.collect")}</button>
        </div>
      </div>
    </div>
  );
}

function GuestBanner() {
  const { t } = useTranslation();
  if (IS_CRAZYGAMES) {
    return (
      <div className="game-banner">
        <span className="hidden sm:inline">{t("guest.crazygames")}</span>
        <span className="sm:hidden">{t("guest.crazygamesShort")}</span>
        <button className="game-btn game-btn--ghost h-8 px-3 text-xs" onClick={() => showCrazyGamesLogin()}>{t("guest.crazygamesButton")}</button>
      </div>
    );
  }
  return (
    <div className="game-banner">
      <span className="hidden sm:inline">{t("guest.web")}</span>
      <span className="sm:hidden">{t("guest.webShort")}</span>
      <a href="/register" className="text-sm font-bold text-launch-300 underline underline-offset-2">{t("guest.webButton")}</a>
    </div>
  );
}
