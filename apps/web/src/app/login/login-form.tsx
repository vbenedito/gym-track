"use client";

import { useLocale, useTranslations } from "next-intl";
import { useActionState } from "react";
import { sendMagicLinkAction, type MagicLinkState } from "./actions";

const initialState: MagicLinkState = { status: "idle" };

function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "";
  }
}

export function LoginForm() {
  const t = useTranslations("login");
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState(sendMagicLinkAction, initialState);

  if (state.status === "sent") {
    return (
      <div className="notice" role="status">
        <p style={{ margin: 0 }}>{t("sent", { email: state.email })}</p>
        <p className="muted small" style={{ margin: "4px 0 0" }}>
          {t("sentHint")}
        </p>
      </div>
    );
  }

  return (
    <form
      className="stack"
      action={(formData) => {
        formData.set("timezone", browserTimezone());
        dispatch(formData);
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <label htmlFor="email">{t("emailLabel")}</label>
      <input
        id="email"
        name="email"
        type="email"
        autoComplete="email"
        placeholder={t("emailPlaceholder")}
        required
        aria-invalid={state.status === "error" || undefined}
        aria-describedby={state.status === "error" ? "login-error" : undefined}
      />
      {state.status === "error" && (
        <p id="login-error" className="error small" role="alert" style={{ margin: 0 }}>
          {t(`errors.${state.error}`)}
        </p>
      )}
      <button type="submit" className="primary" disabled={pending}>
        {pending ? t("sending") : t("submit")}
      </button>
    </form>
  );
}
