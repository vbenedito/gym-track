import { getTranslations } from "next-intl/server";
import { ROUTES } from "@/lib/access";
import { guardPage } from "@/lib/session";
import { ImportForm } from "./import-form";

const STEPS = ["export", "unzip", "choose"] as const;

export default async function ImportPage() {
  await guardPage(ROUTES.import);
  const t = await getTranslations("import");

  return (
    <div className="stack">
      <div className="card stack">
        <div>
          <h1>{t("title")}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {t("intro")}
          </p>
        </div>
        <section>
          <h2>{t("stepsTitle")}</h2>
          <ol className="consent-list">
            {STEPS.map((step) => (
              <li key={step}>{t(`steps.${step}`)}</li>
            ))}
          </ol>
        </section>
        <p className="notice" style={{ margin: 0 }}>
          {t("privacyNote")}
        </p>
      </div>
      <div className="card">
        <ImportForm />
      </div>
    </div>
  );
}
