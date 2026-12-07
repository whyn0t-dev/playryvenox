import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

const DONE_KEY = "ryv_tutorial";

export function tutorialDone() {
  try {
    return window.localStorage.getItem(DONE_KEY) === "done";
  } catch (_) {
    return false;
  }
}

export function finishTutorial() {
  try {
    window.localStorage.setItem(DONE_KEY, "done");
  } catch (_) {}
}

/**
 * Played onboarding: an animated hand taps on the next thing to do, with a
 * two-word bubble. It follows its target (resize, scroll, tab change) and
 * hides when the target is not on screen. A small "skip" ends the tutorial.
 */
export default function CoachHand({ selector, label, onSkip }) {
  const { t } = useTranslation();
  const [pos, setPos] = useState(null);

  useEffect(() => {
    if (!selector) {
      setPos(null);
      return undefined;
    }
    let raf = 0;
    const measure = () => {
      const el = document.querySelector(selector);
      if (!el) return setPos(null);
      const r = el.getBoundingClientRect();
      const visible = r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
      setPos(visible ? { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height } : null);
    };
    measure();
    const id = setInterval(measure, 250);
    const onMove = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      clearInterval(id);
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [selector]);

  if (!pos) return null;
  // bubble above the target unless it is near the top of the screen
  const above = pos.y > 120;
  // keep the bubble inside the screen (targets can sit near an edge)
  const half = Math.min(130, (label || "").length * 4.5 + 40);
  const bx = Math.max(half + 8, Math.min(window.innerWidth - half - 8, pos.x));
  return (
    <div className="coach" aria-hidden="false">
      <div className="coach__ring" style={{ left: pos.x, top: pos.y }} />
      <div className="coach__hand" style={{ left: pos.x, top: pos.y }}>
        <svg viewBox="0 0 64 64" width="56" height="56" aria-hidden="true">
          <path
            d="M24 6c3 0 5 2 5 5v18l2-1c3-1 6 1 6 4v1l2-1c3-1 6 1 6 4v1l1 0c3-1 6 1 6 4v10c0 8-6 13-14 13h-6c-5 0-8-2-11-6L9 43c-2-3-1-6 2-7 2-1 4 0 6 2l2 2V11c0-3 2-5 5-5z"
            fill="#FFFFFF"
            stroke="#14123B"
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      {label && (
        <div className={`coach__bubble ${above ? "coach__bubble--above" : "coach__bubble--below"}`} style={{ left: bx, top: above ? pos.y - pos.h / 2 - 12 : pos.y + pos.h / 2 + 56 }}>
          {label}
          {onSkip && (
            <button type="button" className="coach__skip" onClick={onSkip}>
              {t("coach.skip")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
