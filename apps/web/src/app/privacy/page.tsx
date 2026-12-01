import { getTranslations } from "next-intl/server";

export default async function PrivacyPage() {
  const t = await getTranslations("privacy");
  return (
    <article className="card stack">
      <h1>{t("title")}</h1>
      <p className="notice small" style={{ margin: 0 }}>
        {t("draft")}
      </p>
      <p style={{ margin: 0 }}>{t("body")}</p>
    </article>
  );
}
