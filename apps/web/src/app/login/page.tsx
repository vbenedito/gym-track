import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { ROUTES } from "@/lib/access";
import { guardPage } from "@/lib/session";
import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await guardPage(ROUTES.login);
  const { error } = await searchParams;
  const t = await getTranslations("login");
  const common = await getTranslations("common");

  return (
    <div className="card stack">
      <div>
        <h1>{t("title")}</h1>
        <p className="muted" style={{ margin: 0 }}>
          {t("subtitle")}
        </p>
      </div>
      {error === "link" && (
        <p className="notice error" role="alert" style={{ margin: 0 }}>
          {t("errors.link")}
        </p>
      )}
      <LoginForm />
      <p className="muted small" style={{ margin: 0 }}>
        <Link href={ROUTES.privacy}>{common("privacyPolicy")}</Link>
      </p>
    </div>
  );
}
