import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import { formatApiErrorDetail, useAuth } from "../contexts/AuthContext";
import { gameplayStart, gameplayStop, happytime, loadingStop } from "../platform/platform";
import { formatNumber } from "./format";
import { sfx } from "./sfx";
import { confetti } from "./fx";

const FLUSH_MS = 2000; // clicks go to the server in batches every 2 s
const POLL_MS = 30000; // full resync every 30 s (the counter is extrapolated in between)
const TICK_MS = 100;
const MAX_BATCH = 200;

/*
 * The last game state is kept on the device: a returning player sees their
 * company instantly while the server (which may be waking up) confirms it.
 */
const STATE_CACHE = "ryv_state_v1";
function readCachedState(uid) {
  if (!uid) return null;
  try {
    const c = JSON.parse(window.localStorage.getItem(STATE_CACHE) || "null");
    return c && c.uid === uid && c.data ? c.data : null;
  } catch (_) {
    return null;
  }
}
function writeCachedState(uid, data) {
  if (!uid) return;
  try {
    // one-off fields are not replayed from the cache
    const { welcome_back, achievements_unlocked, frenzy, ...rest } = data; // eslint-disable-line no-unused-vars
    window.localStorage.setItem(STATE_CACHE, JSON.stringify({ uid, at: Date.now(), data: rest }));
  } catch (_) {}
}

/** Same shape as the /game/state "campaigns" summary, from a /campaigns response. */
function summarize(data) {
  const waiting = data.running.filter((r) => !r.ready).map((r) => r.seconds_left);
  return {
    running: data.running.length,
    ready: data.running.filter((r) => r.ready).length,
    next_ready_in: waiting.length ? Math.min(...waiting) : null,
    _at: Date.now(),
  };
}

/**
 * Client side of the server-authoritative game loop.
 * - The server is the source of truth for every number.
 * - Between syncs the counter is extrapolated locally (passive income +
 *   clicks not yet confirmed) so it moves smoothly at 10 fps.
 * About 0.5 request/s per active player (measured: 300 players on one
 * instance at ~20 ms median latency).
 */
export default function useGameEngine() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const uid = user?.id;
  const cached = useRef(undefined);
  if (cached.current === undefined) cached.current = readCachedState(uid);
  const [state, setState] = useState(() => cached.current);
  const [displayUsers, setDisplayUsers] = useState(() => cached.current?.current_users || 0);
  const [loading, setLoading] = useState(() => !cached.current);
  const [error, setError] = useState(null);
  const [buying, setBuying] = useState(null);
  const [frenzy, setFrenzy] = useState(null); // { mult, until }
  const [welcomeBack, setWelcomeBack] = useState(null);

  const base = useRef(
    cached.current
      ? { users: cached.current.current_users || 0, at: Date.now(), passive: cached.current.passive_income || 0, click: cached.current.click_power || 1 }
      : { users: 0, at: Date.now(), passive: 0, click: 1 }
  );
  const pending = useRef(0);
  const inFlight = useRef(0);
  const flushing = useRef(null);
  const firstLoad = useRef(true);
  const frenzyRef = useRef(null);

  const clickValue = () => {
    const f = frenzyRef.current;
    return base.current.click * (f && f.until > Date.now() ? f.mult : 1);
  };

  const setFrenzyFrom = (payload) => {
    const f = payload ? { mult: payload.mult, until: Date.now() + payload.seconds_left * 1000 } : null;
    frenzyRef.current = f;
    setFrenzy(f);
  };

  const announceAchievements = useCallback(
    (list) => {
      (list || []).forEach((a) => {
        sfx.achievement();
        toast.success(t("achievements.unlocked", { name: t(`achievements.items.${a.id}.name`) }), {
          description: a.reward > 0 ? t("achievements.reward", { amount: formatNumber(a.reward) }) : undefined,
        });
        happytime();
      });
    },
    [t]
  );

  const setBase = (users, patch = {}) => {
    base.current = { ...base.current, users, at: Date.now(), ...patch };
  };

  const fetchState = useCallback(async (opts) => {
    const silent = !!(opts && opts.silent === true);
    try {
      const { data } = await api.get("/game/state");
      writeCachedState(uid, data);
      setState(data.campaigns ? { ...data, campaigns: { ...data.campaigns, _at: Date.now() } } : data);
      setBase(data.current_users, { passive: data.passive_income, click: data.click_power });
      setFrenzyFrom(data.frenzy);
      setError(null);
      if (firstLoad.current) {
        firstLoad.current = false;
        if (data.welcome_back) setWelcomeBack(data.welcome_back);
      }
      announceAchievements(data.achievements_unlocked);
      setLoading(false);
      return data;
    } catch (e) {
      if (silent) return null; // a retry follows: keep the loader on screen
      setError(e);
      if (e.response?.status !== 401) toast.error(t("game.errors.syncFailed"));
      setLoading(false);
      return null;
    }
  }, [t, announceAchievements, uid]);

  const flush = useCallback(async () => {
    if (flushing.current) return flushing.current;
    const count = Math.min(pending.current, MAX_BATCH);
    if (count <= 0) return null;
    pending.current -= count;
    inFlight.current = count;
    flushing.current = (async () => {
      try {
        const { data } = await api.post("/game/click", { count });
        inFlight.current = 0;
        setBase(data.current_users);
        if (!data.frenzy) setFrenzyFrom(null);
        setState((s) => (s ? { ...s, current_users: data.current_users, total_users_generated: data.total_users_generated, total_clicks: data.total_clicks } : s));
        announceAchievements(data.achievements_unlocked);
      } catch (e) {
        inFlight.current = 0; // dropped: the next sync corrects the counter
        if (e.response?.status === 429) toast.error(t("game.errors.tooManyClicks"));
      } finally {
        flushing.current = null;
      }
    })();
    return flushing.current;
  }, [t, announceAchievements]);

  const settle = useCallback(async () => {
    await flush();
    if (flushing.current) await flushing.current;
  }, [flush]);

  // boot + polling + batching
  useEffect(() => {
    let alive = true;
    // with a cached state the company is already on screen: playable now
    const playableNow = !!cached.current;
    if (playableNow) {
      loadingStop();
      gameplayStart();
    }
    (async () => {
      // first load: retry quietly a few times (the server may be waking up)
      for (let attempt = 0; attempt < 4 && alive; attempt++) {
        const last = attempt === 3;
        if (await fetchState({ silent: !last || playableNow })) break;
        if (!last) await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      }
      if (!alive || playableNow) return;
      loadingStop();
      gameplayStart();
    })();
    const flushId = setInterval(flush, FLUSH_MS);
    const pollId = setInterval(() => {
      if (document.visibilityState === "visible") fetchState();
    }, POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        gameplayStart();
        fetchState();
      } else {
        flush();
        gameplayStop();
      }
    };
    const onLeave = () => flush();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onLeave);
    return () => {
      alive = false;
      clearInterval(flushId);
      clearInterval(pollId);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onLeave);
      flush();
      gameplayStop();
    };
  }, [fetchState, flush]);

  // smooth local counter
  useEffect(() => {
    const id = setInterval(() => {
      const b = base.current;
      const elapsed = (Date.now() - b.at) / 1000;
      setDisplayUsers(b.users + b.passive * elapsed + (pending.current + inFlight.current) * clickValue());
      if (frenzyRef.current && frenzyRef.current.until <= Date.now()) {
        frenzyRef.current = null;
        setFrenzy(null);
      }
    }, TICK_MS);
    return () => clearInterval(id);
  }, []);

  const click = useCallback(() => {
    pending.current += 1;
    sfx.click();
    if (pending.current >= MAX_BATCH) flush();
    return clickValue();
  }, [flush]);

  const buyUpgrade = useCallback(
    async (upgrade, quantity = 1) => {
      if (buying) return;
      setBuying(upgrade.id);
      try {
        await settle(); // make sure the server counted our clicks first
        const { data } = await api.post("/game/buy-upgrade", { upgrade_id: upgrade.id, quantity });
        setBase(data.current_users, { passive: data.passive_income, click: data.click_power });
        setState((s) =>
          s
            ? {
                ...s,
                current_users: data.current_users,
                click_power: data.click_power,
                passive_income: data.passive_income,
                level: data.level,
                upgrades: s.upgrades.map((u) => (u.id === data.upgrade_id ? { ...u, ...data.upgrade } : u)),
              }
            : s
        );
        if (data.milestone_reached) {
          sfx.milestone();
          toast.success(t("upgrades.milestoneToast", { name: t(`upgrades.items.${upgrade.id}.name`, upgrade.name), level: data.new_level }));
        } else {
          sfx.buy();
        }
        announceAchievements(data.achievements_unlocked);
      } catch (e) {
        sfx.error();
        toast.error(formatApiErrorDetail(e.response?.data?.detail) || t("game.errors.buyUpgradeFailed"));
        fetchState();
      } finally {
        setBuying(null);
      }
    },
    [buying, settle, fetchState, t, announceAchievements]
  );

  const prestige = useCallback(async () => {
    try {
      await settle();
      const { data } = await api.post("/game/prestige");
      sfx.milestone();
      toast.success(t("prestige.done", { points: data.gained_points }));
      happytime();
      announceAchievements(data.achievements_unlocked);
      await fetchState();
      return true;
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
      return false;
    }
  }, [settle, fetchState, t, announceAchievements]);

  const claimViral = useCallback(async () => {
    try {
      await settle();
      const { data } = await api.post("/game/viral");
      sfx.viral();
      happytime();
      if (data.type === "frenzy") {
        setFrenzyFrom({ mult: data.mult, seconds_left: data.seconds });
        toast.success(t("viral.frenzy", { mult: data.mult, seconds: data.seconds }));
      } else {
        setBase(data.current_users);
        toast.success(t("viral.cash", { amount: formatNumber(data.reward) }));
      }
      announceAchievements(data.achievements_unlocked);
      return data;
    } catch (_) {
      return null;
    }
  }, [settle, t, announceAchievements]);

  /** Campaigns: launch spends users, collect credits them (server decides both). */
  const launchCampaign = useCallback(
    async (campaignId) => {
      try {
        await settle(); // the server must count our clicks before we spend
        const { data } = await api.post("/campaigns/launch", { campaign_id: campaignId });
        setBase(data.current_users);
        setState((s) => (s ? { ...s, current_users: data.current_users, campaigns: summarize(data) } : s));
        sfx.buy();
        return data;
      } catch (e) {
        sfx.error();
        toast.error(formatApiErrorDetail(e.response?.data?.detail) || t("campaigns.errors.launch"));
        return null;
      }
    },
    [settle, t]
  );

  const collectCampaigns = useCallback(async () => {
    try {
      await settle();
      const { data } = await api.post("/campaigns/collect");
      setBase(data.current_users, { passive: data.passive_income, click: data.click_power });
      setState((s) =>
        s
          ? {
              ...s,
              current_users: data.current_users,
              click_power: data.click_power,
              passive_income: data.passive_income,
              campaigns: summarize(data),
            }
          : s
      );
      sfx.milestone();
      confetti({ amount: 30 });
      toast.success(t("campaigns.collected", { amount: formatNumber(data.reward), xp: data.xp }));
      if (data.level_up) {
        toast.success(t("campaigns.levelUp", { level: data.new_level }));
        confetti({ amount: 40 });
        happytime();
        fetchState(); // multipliers and offline cap changed
      }
      announceAchievements(data.achievements_unlocked);
      return data;
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || t("campaigns.errors.collect"));
      return null;
    }
  }, [settle, fetchState, t, announceAchievements]);

  /** Startups: buyout / integration level. Bonuses change multipliers. */
  const buyAcquisition = useCallback(
    async (startupId) => {
      try {
        await settle();
        const { data } = await api.post("/acquisitions/buy", { startup_id: startupId });
        setBase(data.current_users, { passive: data.passive_income, click: data.click_power });
        setState((s) =>
          s
            ? {
                ...s,
                current_users: data.current_users,
                click_power: data.click_power,
                passive_income: data.passive_income,
                offline_cap_hours: data.offline_cap_hours,
              }
            : s
        );
        sfx.milestone();
        if (data.new_level === 1) confetti({ amount: 40 });
        toast.success(
          t(data.new_level === 1 ? "acquisitions.boughtToast" : "acquisitions.levelToast", {
            name: t(`acquisitions.items.${startupId}.name`),
            level: data.new_level,
          })
        );
        announceAchievements(data.achievements_unlocked);
        return data;
      } catch (e) {
        sfx.error();
        toast.error(formatApiErrorDetail(e.response?.data?.detail) || t("acquisitions.errors.buy"));
        return null;
      }
    },
    [settle, t, announceAchievements]
  );

  /** World expansion: open the next region (permanent bonus). */
  const openRegion = useCallback(
    async (regionId) => {
      try {
        await settle();
        const { data } = await api.post("/expansion/open");
        setBase(data.current_users, { passive: data.passive_income, click: data.click_power });
        setState((s) =>
          s ? { ...s, current_users: data.current_users, click_power: data.click_power, passive_income: data.passive_income } : s
        );
        sfx.stageUp();
        confetti();
        toast.success(t("expansion.openedToast", { name: t(`expansion.regions.${data.opened || regionId}`) }));
        happytime();
        announceAchievements(data.achievements_unlocked);
        return data;
      } catch (e) {
        sfx.error();
        toast.error(formatApiErrorDetail(e.response?.data?.detail) || t("expansion.errors.open"));
        return null;
      }
    },
    [settle, t, announceAchievements]
  );

  /** Funding: raise the next round (cash + multiplier + perk for this run). */
  const raiseRound = useCallback(async () => {
    try {
      await settle();
      const { data } = await api.post("/funding/raise");
      setBase(data.current_users, { passive: data.passive_income, click: data.click_power });
      sfx.stageUp();
      confetti();
      const roundId = data.raised_round || data.rounds?.[data.raised - 1]?.id;
      toast.success(t("funding.raisedToast", { name: t(`funding.rounds.${roundId}.name`), amount: formatNumber(data.cash) }));
      happytime();
      announceAchievements(data.achievements_unlocked);
      fetchState(); // upgrade prices, viral pace, slots and offline cap may change
      return data;
    } catch (e) {
      sfx.error();
      toast.error(formatApiErrorDetail(e.response?.data?.detail) || t("funding.errors.raise"));
      return null;
    }
  }, [settle, fetchState, t, announceAchievements]);

  /** Apply a reward computed by the server (ad boost, daily bonus…). */
  const applyServerUsers = useCallback((current) => {
    if (typeof current === "number") setBase(current);
  }, []);

  return {
    state,
    displayUsers,
    loading,
    error,
    buying,
    frenzy,
    welcomeBack,
    dismissWelcome: () => setWelcomeBack(null),
    click,
    buyUpgrade,
    prestige,
    claimViral,
    launchCampaign,
    collectCampaigns,
    buyAcquisition,
    openRegion,
    raiseRound,
    refresh: fetchState,
    applyServerUsers,
  };
}
