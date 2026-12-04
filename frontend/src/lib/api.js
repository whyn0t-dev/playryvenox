import axios from "axios";

export const API_ROOT = `${(process.env.REACT_APP_BACKEND_URL || "https://playryvenox.onrender.com").replace(/\/$/, "")}/api`;

/**
 * Shared axios instance. The AuthContext registers a token provider that
 * returns the current bearer token: a Supabase access token (web accounts) or
 * our own session token (CrazyGames players and guests).
 */
let tokenProvider = async () => null;
let onUnauthorized = async () => false;

export function setTokenProvider(fn) {
  tokenProvider = fn;
}
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

export const api = axios.create({ baseURL: API_ROOT, timeout: 15000 });

api.interceptors.request.use(async (config) => {
  const token = await tokenProvider();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (r) => r,
  async (error) => {
    const cfg = error.config;
    if (error.response && error.response.status === 401 && cfg && !cfg.__retried) {
      cfg.__retried = true;
      if (await onUnauthorized()) return api(cfg); // session refreshed: retry once
    }
    return Promise.reject(error);
  }
);

/** Current bearer token (any session kind), or null. */
export const getAccessToken = () => tokenProvider();

/** Helper for pages building headers by hand. */
export async function authHeaders() {
  const token = await tokenProvider();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
