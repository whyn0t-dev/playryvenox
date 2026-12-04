import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import { formatApiErrorDetail } from "../contexts/AuthContext";
import { gameplayStart, gameplayStop, happytime, loadingStop } from "../platform/platform";
import { formatNumber } from "./format";

const FLUSH_MS = 1000; // clicks are sent in batches, about once per second
const POLL_MS = 15000;
const TICK_MS = 100;
const MAX_BATCH = 200;

/**
 * Client side of the server-authoritative game loop.
 * - The server is the source of truth for every number.
 * - Between syncs the counter is extrapolated locally (passive income +
 *   clicks not yet confirmed) so it moves smoothly at 10 fps.
 */
export default function useGameEngine() {
  const { t } = useTranslation();
  const [state, setState] = useState(null);
  const [displayUsers, setDisplayUsers] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [buying, setBuying] = useState(null);

  const base = useRef({ users: 0, at: Date.now(), passive: 0, click: 1 });
  const pending = useRef(0); // clicks not sent yet
  const inFlight = useRef(0); // clicks sent, awaiting response
  const flushing = useRef(null);
  const offlineShown = useRef(false);

  const announceAchievements = useCallback(
    (list) => {
      (list || []).forEach((a) => {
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

  const fetchState = useCallback(async () => {
    try {
      const { data } = await api.get("/game/state");
      setState(data);
      // clicks still pending/in flight are not included in the server value
      setBase(data.current_users, { passive: data.passive_income, click: data.click_power });
      setError(null);
      if (!offlineShown.current) {
        offlineShown.current = true;
        if (data.offline_earned > 0) {
          toast.success(t("game.toasts.offlineEarned", { amount: formatNumber(data.offline_earned) }));
        }
      }
      announceAchievements(data.achievements_unlocked);
      return data;
    } catch (e) {
      setError(e);
      if (e.response?.status !== 401) toast.error(t("game.errors.syncFailed"));
      return null;
    } finally {
      setLoading(false);
    }
  }, [t, announceAchievements]);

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

  // boot + polling + batching
  useEffect(() => {
    let alive = true;
    fetchState().then(() => {
      if (!alive) return;
      loadingStop();
      gameplayStart();
    });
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
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      clearInterval(flushId);
      clearInterval(pollId);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
      gameplayStop();
    };
  }, [fetchState, flush]);

  // smooth local counter
  useEffect(() => {
    const id = setInterval(() => {
      const b = base.current;
      const elapsed = (Date.now() - b.at) / 1000;
      setDisplayUsers(b.users + b.passive * elapsed + (pending.current + inFlight.current) * b.click);
    }, TICK_MS);
    return () => clearInterval(id);
  }, []);

  const click = useCallback(() => {
    pending.current += 1;
    if (pending.current >= MAX_BATCH) flush();
    return base.current.click;
  }, [flush]);

  const buyUpgrade = useCallback(
    async (upgrade) => {
      if (buying) return;
      setBuying(upgrade.id);
      try {
        await flush(); // make sure the server counted our clicks first
        if (flushing.current) await flushing.current;
        const { data } = await api.post("/game/buy-upgrade", { upgrade_id: upgrade.id });
        setBase(data.current_users, { passive: data.passive_income, click: data.click_power });
        setState((s) =>
          s
            ? {
                ...s,
                current_users: data.current_users,
                click_power: data.click_power,
                passive_income: data.passive_income,
                level: data.level,
                upgrades: s.upgrades.map((u) => (u.id === data.upgrade_id ? { ...u, level: data.new_level, cost: data.next_cost } : u)),
              }
            : s
        );
        toast.success(`${t(`upgrades.items.${upgrade.id}.name`, upgrade.name)} — ${t("game.toasts.upgradedToLevel", { level: data.new_level })}`);
        announceAchievements(data.achievements_unlocked);
      } catch (e) {
        toast.error(formatApiErrorDetail(e.response?.data?.detail) || t("game.errors.buyUpgradeFailed"));
        fetchState();
      } finally {
        setBuying(null);
      }
    },
    [buying, flush, fetchState, t, announceAchievements]
  );

  const prestige = useCallback(async () => {
    try {
      await flush();
      const { data } = await api.post("/game/prestige");
      toast.success(t("prestige.done", { points: data.gained_points }));
      happytime();
      announceAchievements(data.achievements_unlocked);
      await fetchState();
      return true;
    } catch (e) {
      toast.error(formatApiErrorDetail(e.response?.data?.detail));
      return false;
    }
  }, [flush, fetchState, t, announceAchievements]);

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
    click,
    buyUpgrade,
    prestige,
    refresh: fetchState,
    applyServerUsers,
  };
}
