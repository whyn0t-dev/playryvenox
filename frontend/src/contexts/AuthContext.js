import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import axios from "axios";
import { supabase } from "../lib/supabase";
import { API_ROOT, api, setTokenProvider, setUnauthorizedHandler } from "../lib/api";
import {
  IS_CRAZYGAMES,
  getCrazyGamesUserToken,
  getGuestToken,
  onCrazyGamesAuthChange,
  setGuestToken,
} from "../platform/platform";

const formatApiErrorDetail = (detail) => {
  if (detail == null) return "Something went wrong. Please try again.";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((e) => (e && typeof e.msg === "string" ? e.msg.replace(/^Value error, /, "") : JSON.stringify(e)))
      .filter(Boolean)
      .join(". ");
  }
  if (detail && typeof detail.msg === "string") return detail.msg;
  return String(detail);
};

const AuthContext = createContext(null);

/*
 * The last platform session (guest or CrazyGames) is kept on the device so a
 * returning player sees their company at once; it is refreshed in the
 * background (and the API refreshes an expired token by itself).
 */
const SESSION_CACHE = "ryv_session";
function readCachedSession() {
  try {
    const c = JSON.parse(window.localStorage.getItem(SESSION_CACHE) || "null");
    return c && c.token && c.user && c.user.id ? c : null;
  } catch (_) {
    return null;
  }
}
function writeCachedSession(value) {
  try {
    if (value) window.localStorage.setItem(SESSION_CACHE, JSON.stringify(value));
    else window.localStorage.removeItem(SESSION_CACHE);
  } catch (_) {}
}

/**
 * Two kinds of sessions:
 *  - "supabase": email account on playryvenox.com (token = Supabase access token)
 *  - "session":  CrazyGames account or guest (token = our API's own JWT)
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null); // null = loading, false = signed out
  const [loading, setLoading] = useState(true);
  const session = useRef({ kind: null, token: null, expiresAt: 0 });
  const refreshing = useRef(null);

  // ------------------------------------------------------- platform sessions
  const startPlatformSession = useCallback(async () => {
    const guestToken = await getGuestToken();
    const cgToken = IS_CRAZYGAMES ? await getCrazyGamesUserToken() : null;
    let data;
    if (cgToken) {
      try {
        ({ data } = await axios.post(`${API_ROOT}/platform/crazygames`, { cg_token: cgToken, guest_token: guestToken || null }));
      } catch (err) {
        // CrazyGames account refused by the server (e.g. misconfigured game id):
        // never block the player, fall back to a guest session.
        if (err.response?.status !== 401) throw err;
        console.warn("[auth] CrazyGames login refused, playing as guest");
      }
    }
    if (!data) {
      ({ data } = await axios.post(`${API_ROOT}/platform/guest`, { guest_token: guestToken || null }));
    }
    if (data.guest_token) await setGuestToken(data.guest_token);
    if (!data.user.is_guest && guestToken) await setGuestToken(null); // guest was linked
    session.current = { kind: "session", token: data.token, expiresAt: Date.now() + (data.expires_in - 60) * 1000 };
    writeCachedSession({ token: data.token, expiresAt: session.current.expiresAt, user: data.user });
    setUser(data.user);
    return data.user;
  }, []);

  const refreshPlatformSession = useCallback(() => {
    if (!refreshing.current) {
      refreshing.current = startPlatformSession().finally(() => {
        refreshing.current = null;
      });
    }
    return refreshing.current;
  }, [startPlatformSession]);

  // ------------------------------------------------------- token provider
  useEffect(() => {
    setTokenProvider(async () => {
      const s = session.current;
      if (s.kind === "session") {
        if (Date.now() > s.expiresAt) await refreshPlatformSession().catch(() => null);
        return session.current.token;
      }
      if (s.kind === "supabase") {
        const { data } = await supabase.auth.getSession(); // auto-refreshed by supabase-js
        return data.session?.access_token || null;
      }
      return null;
    });
    setUnauthorizedHandler(async () => {
      if (session.current.kind !== "session") return false;
      try {
        await refreshPlatformSession();
        return true;
      } catch (_) {
        return false;
      }
    });
  }, [refreshPlatformSession]);

  // ------------------------------------------------------- web accounts
  const loadSupabaseUser = useCallback(async (authUser) => {
    session.current = { kind: "supabase", token: null, expiresAt: 0 };
    // A guest who just created an account keeps their progress.
    const guestToken = await getGuestToken();
    if (guestToken) {
      try {
        await api.post("/platform/link-guest", { guest_token: guestToken });
        await setGuestToken(null);
        writeCachedSession(null);
      } catch (e) {
        const code = e.response?.status;
        if (code === 404 || code === 409) await setGuestToken(null);
      }
    }
    try {
      const { data } = await api.get("/auth/me");
      setUser(data);
      return data;
    } catch (_) {
      const fallback = {
        id: authUser.id,
        email: authUser.email,
        username: authUser.user_metadata?.username ?? null,
        platform: "web",
        is_guest: false,
      };
      setUser(fallback);
      return fallback;
    }
  }, []);

  // ------------------------------------------------------- boot
  useEffect(() => {
    let unsubscribe = () => {};
    let cancelled = false;

    // Show the cached player at once; the real session check runs behind it.
    const applyCachedSession = () => {
      const cached = readCachedSession();
      if (!cached) return false;
      session.current = { kind: "session", token: cached.token, expiresAt: cached.expiresAt };
      setUser(cached.user);
      setLoading(false);
      return true;
    };

    (async () => {
      let fromCache = false;
      try {
        if (IS_CRAZYGAMES) {
          fromCache = applyCachedSession();
          // CrazyGames: automatic login (account or guest), never an email form.
          // Retried a few times: the first request may hit a waking server.
          for (let attempt = 0; ; attempt++) {
            try {
              await startPlatformSession();
              break;
            } catch (err) {
              const status = err.response?.status;
              // 429 (shared network busy) and 5xx (server waking up) are worth a retry
              if (attempt >= 3 || cancelled || (status && status < 500 && status !== 429)) {
                if (fromCache) break; // keep playing with the cached session
                throw err;
              }
              await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
            }
          }
          unsubscribe = await onCrazyGamesAuthChange(() => {
            // Player logged in on CrazyGames mid-game: link the guest progress.
            refreshPlatformSession().catch(console.error);
          });
          return;
        }
        const { data } = await supabase.auth.getSession();
        if (data.session?.user) {
          await loadSupabaseUser(data.session.user);
        } else if (await getGuestToken()) {
          // resume the guest who played before
          const cached = readCachedSession();
          if (cached && cached.user.is_guest) {
            fromCache = applyCachedSession();
            startPlatformSession().catch(() => {}); // refresh behind the scenes
          } else {
            await startPlatformSession();
          }
        } else if (!cancelled) {
          setUser(false);
        }
      } catch (e) {
        console.error("Auth boot failed:", e);
        if (!cancelled && !fromCache) setUser(false);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    let sub = null;
    if (!IS_CRAZYGAMES) {
      const { data } = supabase.auth.onAuthStateChange((event, s) => {
        setTimeout(async () => {
          if (s?.user) await loadSupabaseUser(s.user);
          else if (event === "SIGNED_OUT" && session.current.kind === "supabase") {
            session.current = { kind: null, token: null, expiresAt: 0 };
            setUser(false);
          }
        }, 0);
      });
      sub = data.subscription;
    }

    return () => {
      cancelled = true;
      unsubscribe();
      sub?.unsubscribe();
    };
  }, [startPlatformSession, refreshPlatformSession, loadSupabaseUser]);

  // ------------------------------------------------------- actions (web only)
  const playAsGuest = async () => {
    try {
      const u = await startPlatformSession();
      return { success: true, user: u };
    } catch (e) {
      return { success: false, error: formatApiErrorDetail(e.response?.data?.detail || e.message) };
    }
  };

  const login = async (email, password) => {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (!data?.user) return { success: false, error: "Unable to retrieve user after login." };
      const resolved = await loadSupabaseUser(data.user);
      return { success: true, user: resolved };
    } catch (error) {
      let message = formatApiErrorDetail(error.message || error);
      const m = (error.message || "").toLowerCase();
      if (m.includes("invalid login credentials")) message = "Invalid email or password. Please try again.";
      else if (m.includes("email not confirmed")) message = "Please confirm your email address before logging in.";
      return { success: false, error: message };
    }
  };

  const register = async (email, password, username) => {
    try {
      const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { username } } });
      if (error) throw error;
      if (!data?.session) {
        return {
          success: true,
          user: null,
          message: "Account created successfully. Please check your email to confirm your account.",
        };
      }
      const resolved = await loadSupabaseUser(data.user);
      return { success: true, user: resolved };
    } catch (error) {
      let message = formatApiErrorDetail(error.message || error);
      if (message.toLowerCase().includes("already registered")) message = "An account with this email already exists.";
      return { success: false, error: message };
    }
  };

  const logout = async () => {
    if (IS_CRAZYGAMES) return; // logging out in-game is not allowed on CrazyGames
    try {
      if (session.current.kind === "supabase") await supabase.auth.signOut();
    } catch (error) {
      console.error("Logout error:", error);
    } finally {
      session.current = { kind: null, token: null, expiresAt: 0 };
      writeCachedSession(null);
      setUser(false);
    }
  };

  const value = {
    user,
    loading,
    login,
    register,
    logout,
    playAsGuest,
    checkAuth: async () => user,
    isAuthenticated: !!user,
    isGuest: !!user && !!user.is_guest,
    canLogout: !IS_CRAZYGAMES && !!user && !user.is_guest,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
}

export { formatApiErrorDetail };
