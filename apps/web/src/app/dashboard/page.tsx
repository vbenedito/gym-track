import { getFormatter, getTranslations } from "next-intl/server";
import { SignOutButton } from "@/components/sign-out-button";
import { ROUTES } from "@/lib/access";
import { guardPage } from "@/lib/session";

export default async function DashboardPage() {
  // Server-side consent check: never rely on the proxy alone.
  const session = await guardPage(ROUTES.dashboard);
  const profile = session?.profile;
  const t = await getTranslations("dashboard");
  const common = await getTranslations("common");
  const format = await getFormatter();

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 16 }}>
        <h1>{t("title")}</h1>
        <SignOutButton />
      </div>

      <section className="card empty">
        <div className="empty-icon" aria-hidden>
          🏃
        </div>
        <h2>{t("emptyTitle")}</h2>
        <p className="muted" style={{ margin: "0 auto", maxWidth: 440 }}>
          {t("emptyBody")}
        </p>
      </section>

      {profile && (
        <section className="card">
          <h2>{t("settingsTitle")}</h2>
          <dl className="settings">
            <dt>{t("locale")}</dt>
            <dd>{common(`languages.${profile.locale}`)}</dd>
            <dt>{t("timezone")}</dt>
            <dd>{profile.timezone}</dd>
            {profile.consentAt && profile.consentVersion && (
              <>
                <dt>{t("consentGiven")}</dt>
                <dd>
                  {t("consentValue", {
                    date: format.dateTime(new Date(profile.consentAt), {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone: profile.timezone,
                    }),
                    version: profile.consentVersion,
                  })}
                </dd>
              </>
            )}
          </dl>
        </section>
      )}
    </div>
  );
}
