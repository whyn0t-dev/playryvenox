import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import Seo from "../components/Seo";

const STEPS = ["tap", "upgrades", "team", "campaigns", "funding", "acquisitions", "expansion", "prestige"];
const TIPS = 4;

/** Public guide (indexed): English by default, French with the language switch. */
export default function HowToPlayPage() {
  const { t } = useTranslation();
  return (
    <div className="min-h-screen text-foreground px-6 py-16">
      <Seo page="/how-to-play" />
      <div className="max-w-5xl mx-auto space-y-12">
        <header className="text-center space-y-6">
          <p className="text-sm uppercase tracking-[0.3em] text-muted-foreground">{t("howto.kicker")}</p>
          <h1 className="text-4xl md:text-6xl font-bold">{t("howto.title")}</h1>
          <p className="text-lg text-muted-foreground max-w-3xl mx-auto leading-8">{t("howto.intro")}</p>
        </header>

        <section className="rounded-2xl border border-border bg-card p-8">
          <h2 className="text-3xl font-semibold mb-4">{t("howto.basics.title")}</h2>
          <p className="text-muted-foreground leading-8">{t("howto.basics.text")}</p>
        </section>

        <section>
          <h2 className="text-3xl font-semibold mb-6">{t("howto.stepsTitle")}</h2>
          <ol className="grid gap-6 md:grid-cols-2">
            {STEPS.map((id, i) => (
              <li key={id} className="rounded-2xl border border-border bg-card p-6">
                <div className="text-3xl font-bold mb-3 text-primary">{String(i + 1).padStart(2, "0")}</div>
                <h3 className="text-xl font-semibold mb-2">{t(`howto.steps.${id}.title`)}</h3>
                <p className="text-muted-foreground leading-7">{t(`howto.steps.${id}.text`)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="rounded-2xl border border-border bg-card p-8">
          <h2 className="text-3xl font-semibold mb-4">{t("howto.tipsTitle")}</h2>
          <ul className="list-disc space-y-3 pl-5 text-muted-foreground leading-7">
            {Array.from({ length: TIPS }, (_, i) => (
              <li key={i}>{t(`howto.tips.${i}`)}</li>
            ))}
          </ul>
        </section>

        <section className="text-center space-y-4">
          <h2 className="text-2xl font-semibold">{t("howto.cta.title")}</h2>
          <p className="text-muted-foreground max-w-2xl mx-auto leading-8">{t("howto.cta.text")}</p>
          <Link to="/game" className="game-btn game-btn--primary inline-flex px-6">{t("howto.cta.button")}</Link>
        </section>
      </div>
    </div>
  );
}
