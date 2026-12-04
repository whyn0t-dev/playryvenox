import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/** Shown under a loader when the server takes a while to answer (cold start). */
export default function SlowHint({ delay = 5000 }) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setShow(true), delay);
    return () => clearTimeout(id);
  }, [delay]);
  if (!show) return null;
  return <p className="max-w-xs text-center text-sm text-muted-foreground">{t("common.slowServer")}</p>;
}
