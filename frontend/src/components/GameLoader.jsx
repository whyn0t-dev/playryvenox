import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import OfficeScene from "../game/OfficeScene";
import SlowHint from "./SlowHint";

const TIPS = 4;

/** Loading screen: the garage startup at work, a progress bar and quick tips. */
export default function GameLoader({ fullScreen = false }) {
  const { t } = useTranslation();
  const [tip, setTip] = useState(0);
  const [progress, setProgress] = useState(8);
  useEffect(() => {
    const id = setInterval(() => setTip((n) => (n + 1) % TIPS), 3200);
    // eases toward 95 %: it never looks stuck, and never claims to be done
    const p = setInterval(() => setProgress((v) => v + (95 - v) * 0.08), 300);
    return () => {
      clearInterval(id);
      clearInterval(p);
    };
  }, []);
  return (
    <div className={`game-loader ${fullScreen ? "h-[100dvh]" : "h-full min-h-[60vh]"}`} role="status" aria-live="polite" data-testid="game-loader">
      <div className="game-loader__scene">
        <OfficeScene stageIndex={0} levels={{}} centered />
      </div>
      <div className="game-loader__title">Ryvenox <span>Empire</span></div>
      <div className="game-loader__bar" aria-hidden="true">
        <span style={{ width: `${progress}%` }} />
      </div>
      <p className="game-loader__tip">{t(`loader.tips.${tip}`)}</p>
      <SlowHint />
    </div>
  );
}
