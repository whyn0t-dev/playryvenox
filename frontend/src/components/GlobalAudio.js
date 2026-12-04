import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

// Relative to PUBLIC_URL so it also works when the game is served from a
// sub-folder (CrazyGames upload).
const MUSIC = `${process.env.PUBLIC_URL || ""}/sounds/music.mp3`;

export default function GlobalAudio({ enabled, always = false }) {
  const audioRef = useRef(null);
  const location = useLocation();

  const getMusicByRoute = (pathname) => {
    if (always) return MUSIC;
    if (["/", "/game", "/leaderboard"].includes(pathname)) return MUSIC;
    return null;
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const musicSrc = getMusicByRoute(location.pathname);

    // Stop si désactivé
    if (!enabled || !musicSrc) {
      audio.pause();
      audio.currentTime = 0;
      return;
    }

    // Change musique seulement si différente
    if (!audio.src.endsWith(musicSrc.replace(/^\.\//, "/").replace(/^\./, ""))) {
      audio.src = musicSrc;
      audio.load();
    }

    // Fade-in 🔥
    audio.volume = 0;
    let volume = 0;
    const target = 0.25;

    const fade = setInterval(() => {
      if (volume < target) {
        volume += 0.02;
        audio.volume = volume;
      } else {
        clearInterval(fade);
      }
    }, 100);

    audio.play().catch(() => {});

    return () => clearInterval(fade);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, location.pathname, always]);

  return <audio ref={audioRef} loop preload="auto" />;
}