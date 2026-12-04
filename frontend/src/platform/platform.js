/**
 * Platform layer: the same React build runs on playryvenox.com ("web") and
 * on CrazyGames ("crazygames"). Everything platform-specific goes through here.
 *
 * Detection order:
 *   1. REACT_APP_PLATFORM at build time ("crazygames" for the zip uploaded to CrazyGames)
 *   2. ?platform=crazygames in the URL (iframe-hosted version)
 *   3. default: "web"
 */
const SDK_URL = "https://sdk.crazygames.com/crazygames-sdk-v3.js";

function detectPlatform() {
  const fromBuild = (process.env.REACT_APP_PLATFORM || "").toLowerCase();
  if (fromBuild === "crazygames") return "crazygames";
  try {
    const qs = new URLSearchParams(window.location.search);
    if ((qs.get("platform") || "").toLowerCase() === "crazygames") return "crazygames";
  } catch (_) {
    /* ignore */
  }
  return "web";
}

export const PLATFORM = detectPlatform();
export const IS_CRAZYGAMES = PLATFORM === "crazygames";

/** What each platform allows (CrazyGames forbids external ads, links, login). */
export const capabilities = {
  emailAccounts: !IS_CRAZYGAMES,
  externalLinks: !IS_CRAZYGAMES,
  externalAds: !IS_CRAZYGAMES, // AdSense / GameMonetize
  rewardedAds: IS_CRAZYGAMES,
  marketingPages: !IS_CRAZYGAMES, // about, FAQ, home landing page…
};

let sdkPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error("CrazyGames SDK failed to load"));
    document.head.appendChild(s);
  });
}

/** Returns the initialised CrazyGames SDK, or null on the web platform / on failure. */
export function getSdk() {
  if (!IS_CRAZYGAMES) return Promise.resolve(null);
  if (!sdkPromise) {
    sdkPromise = loadScript(SDK_URL)
      .then(async () => {
        const sdk = window.CrazyGames && window.CrazyGames.SDK;
        if (!sdk) return null;
        await sdk.init();
        // "disabled" = running outside CrazyGames: behave as if no SDK.
        return sdk.environment === "disabled" ? null : sdk;
      })
      .catch((e) => {
        console.warn("[platform] CrazyGames SDK unavailable:", e);
        return null;
      });
  }
  return sdkPromise;
}

// ------------------------------------------------------------- lifecycle
async function call(fn) {
  try {
    const sdk = await getSdk();
    if (sdk) fn(sdk);
  } catch (e) {
    console.warn("[platform]", e);
  }
}
export const loadingStart = () => call((s) => s.game.loadingStart());
export const loadingStop = () => call((s) => s.game.loadingStop());
export const gameplayStart = () => call((s) => s.game.gameplayStart());
export const gameplayStop = () => call((s) => s.game.gameplayStop());
export const happytime = () => call((s) => s.game.happytime());

// ------------------------------------------------------------- user
/** CrazyGames user JWT, or null for a CrazyGames guest / web platform. */
export async function getCrazyGamesUserToken() {
  const sdk = await getSdk();
  if (!sdk) return null;
  try {
    if (!sdk.user.isUserAccountAvailable) return null;
    return (await sdk.user.getUserToken()) || null;
  } catch (_) {
    return null; // not logged in on CrazyGames
  }
}

/**
 * CrazyGames "mute audio" setting (game.settings.muteAudio): calls fn(muted)
 * now and on every change. Returns an unsubscribe function.
 */
export function onPlatformMuteChange(fn) {
  let active = true;
  let listener = null;
  getSdk().then((sdk) => {
    if (!active || !sdk || !sdk.game) return;
    try {
      fn(!!(sdk.game.settings && sdk.game.settings.muteAudio));
      listener = (settings) => fn(!!(settings && settings.muteAudio));
      sdk.game.addSettingsChangeListener && sdk.game.addSettingsChangeListener(listener);
    } catch (e) {
      console.warn("[platform]", e);
    }
  });
  return () => {
    active = false;
    getSdk().then((sdk) => {
      try {
        if (listener && sdk && sdk.game && sdk.game.removeSettingsChangeListener) sdk.game.removeSettingsChangeListener(listener);
      } catch (_) {}
    });
  };
}

export async function onCrazyGamesAuthChange(listener) {
  const sdk = await getSdk();
  if (!sdk || !sdk.user || !sdk.user.addAuthListener) return () => {};
  sdk.user.addAuthListener(listener);
  return () => sdk.user.removeAuthListener && sdk.user.removeAuthListener(listener);
}

/** Opens the CrazyGames login popup (only on an explicit player action). */
export async function showCrazyGamesLogin() {
  const sdk = await getSdk();
  if (!sdk) return null;
  try {
    return await sdk.user.showAuthPrompt();
  } catch (_) {
    return null;
  }
}

// ------------------------------------------------------------- storage
// Guest progress key: CrazyGames Data module when available (synced by
// CrazyGames), localStorage otherwise. Wrapped: storage can throw in iframes.
const GUEST_KEY = "ryvenox_guest_token";

export async function getGuestToken() {
  const sdk = await getSdk();
  try {
    if (sdk && sdk.data) return sdk.data.getItem(GUEST_KEY);
  } catch (_) {}
  try {
    return window.localStorage.getItem(GUEST_KEY);
  } catch (_) {
    return null;
  }
}

export async function setGuestToken(value) {
  const sdk = await getSdk();
  try {
    if (sdk && sdk.data) {
      value ? sdk.data.setItem(GUEST_KEY, value) : sdk.data.removeItem(GUEST_KEY);
      return;
    }
  } catch (_) {}
  try {
    value ? window.localStorage.setItem(GUEST_KEY, value) : window.localStorage.removeItem(GUEST_KEY);
  } catch (_) {}
}

// ------------------------------------------------------------- ads
const adListeners = new Set();
/** Subscribe to ad start/end to mute audio and pause the game. */
export function onAdStateChange(fn) {
  adListeners.add(fn);
  return () => adListeners.delete(fn);
}
const emitAd = (playing) => adListeners.forEach((fn) => fn(playing));

function requestAd(type) {
  return new Promise(async (resolve) => {
    const sdk = await getSdk();
    if (!sdk) return resolve(false);
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      emitAd(false);
      gameplayStart();
      resolve(ok);
    };
    try {
      sdk.ad.requestAd(type, {
        adStarted: () => {
          gameplayStop();
          emitAd(true);
        },
        adFinished: () => finish(true),
        adError: () => finish(false), // also called when no ad is available
      });
    } catch (_) {
      finish(false);
    }
  });
}

/** Resolves true only if the rewarded video was fully watched: reward only then. */
export const showRewardedAd = () => requestAd("rewarded");
/** Midgame ad at a natural break (CrazyGames paces them itself). */
export const showMidgameAd = () => requestAd("midgame");

export async function hasAdblock() {
  const sdk = await getSdk();
  if (!sdk) return false;
  try {
    return await sdk.ad.hasAdblock();
  } catch (_) {
    return false;
  }
}
