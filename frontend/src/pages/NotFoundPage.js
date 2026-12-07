import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import Seo from "../components/Seo";

/** Unknown address: tells search engines not to index it (the server also answers 404). */
export default function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <Seo page="404" />
      <p className="font-display text-7xl font-extrabold text-primary">404</p>
      <h1 className="font-display text-2xl font-bold">{t("notFound.title")}</h1>
      <p className="max-w-md text-muted-foreground">{t("notFound.text")}</p>
      <div className="flex flex-wrap justify-center gap-3">
        <Link to="/" className="game-btn game-btn--primary">{t("notFound.home")}</Link>
        <Link to="/game" className="game-btn game-btn--ghost">{t("notFound.play")}</Link>
      </div>
    </div>
  );
}
