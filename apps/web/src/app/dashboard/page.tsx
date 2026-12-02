import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { SignOutButton } from "@/components/sign-out-button";
import { ROUTES } from "@/lib/access";
import { guardPage } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { activityKey, formatDuration, humanizeActivityType } from "@/lib/workout-format";
import { getRecentWorkouts } from "@/lib/workouts";

const RECENT_LIMIT = 20;

export default async function DashboardPage() {
  // Server-side consent check: never rely on the proxy alone.
  const session = await guardPage(ROUTES.dashboard);
  const profile = session?.profile;
  const t = await getTranslations("dashboard");
  const common = await getTranslations("common");
  const format = await getFormatter();
  const tw = await getTranslations("workouts");
  // Row-level security limits the rows to the signed-in user.
  const workouts = await getRecentWorkouts(await createSupabaseServerClient(), RECENT_LIMIT);
  const timeZone = profile?.timezone;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 16 }}>
        <h1>{t("title")}</h1>
        <SignOutButton />
      </div>

      <p>
        <Link href={ROUTES.import} className="button primary">
          {t("importCta")}
        </Link>
      </p>

      {workouts.length === 0 ? (
        <section className="card empty">
          <div className="empty-icon" aria-hidden>
            🏃
          </div>
          <h2>{t("emptyTitle")}</h2>
          <p className="muted" style={{ margin: "0 auto", maxWidth: 440 }}>
            {t("emptyBody")}
          </p>
        </section>
      ) : (
        <section className="card" aria-labelledby="recent-title">
          <h2 id="recent-title">{t("recentTitle")}</h2>
          <ul className="workout-list" aria-label={t("recentLabel", { count: workouts.length })}>
            {workouts.map((workout) => {
              const key = activityKey(workout.activityType);
              const duration = formatDuration(workout.durationS);
              return (
                <li key={workout.id} className="workout">
                  <div className="workout-head">
                    <span className="workout-title">
                      {key ? tw(`activity.${key}`) : humanizeActivityType(workout.activityType)}
                    </span>
                    <span className="badge">{tw(`kind.${workout.kind}`)}</span>
                  </div>
                  <time className="muted small" dateTime={workout.startAt}>
                    {format.dateTime(new Date(workout.startAt), { dateStyle: "medium", timeStyle: "short", timeZone })}
                  </time>
                  <dl className="workout-stats">
                    <div>
                      <dt>{tw("duration")}</dt>
                      <dd>{duration.kind === "clock" ? duration.text : tw("minutes", { count: duration.minutes })}</dd>
                    </div>
                    <div>
                      <dt>{tw("distance")}</dt>
                      <dd>
                        {workout.distanceM === null
                          ? tw("none")
                          : tw("km", {
                              value: format.number(workout.distanceM / 1000, {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              }),
                            })}
                      </dd>
                    </div>
                    <div>
                      <dt>{tw("avgHr")}</dt>
                      <dd>{workout.avgHr === null ? tw("none") : tw("bpm", { count: workout.avgHr })}</dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        </section>
      )}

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
