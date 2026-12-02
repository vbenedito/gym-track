import { getTranslations } from "next-intl/server";
import { SignOutButton } from "@/components/sign-out-button";
import { ROUTES } from "@/lib/access";
import { guardPage } from "@/lib/session";
import { ConsentForm } from "./consent-form";

const ITEMS = ["data", "purpose", "ai", "control"] as const;

export default async function ConsentPage() {
  await guardPage(ROUTES.consent);
  const t = await getTranslations("consent");

  return (
    <div className="card stack">
      <div>
        <h1>{t("title")}</h1>
        <p className="muted" style={{ margin: 0 }}>
          {t("intro")}
        </p>
      </div>
      <section>
        <h2>{t("whatTitle")}</h2>
        <ul className="consent-list">
          {ITEMS.map((item) => (
            <li key={item}>{t(`items.${item}`)}</li>
          ))}
        </ul>
      </section>
      <ConsentForm />
      <SignOutButton />
    </div>
  );
}
