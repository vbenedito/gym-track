"use client";

import { CONSENT_VERSION } from "@gym-track/contracts";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState } from "react";
import { giveConsentAction, type ConsentState } from "./actions";

const initialState: ConsentState = { status: "idle" };

export function ConsentForm() {
  const t = useTranslations("consent");
  const common = useTranslations("common");
  const [state, dispatch, pending] = useActionState(giveConsentAction, initialState);

  return (
    <form action={dispatch} className="stack">
      <input type="hidden" name="version" value={CONSENT_VERSION} />
      <label className="checkbox-row">
        <input type="checkbox" name="agree" required aria-describedby={state.status === "error" ? "consent-error" : undefined} />
        <span>
          {t("checkbox")} <Link href="/privacy">{common("privacyPolicy")}</Link>
        </span>
      </label>
      {state.status === "error" && (
        <p id="consent-error" className="error small" role="alert" style={{ margin: 0 }}>
          {t(`errors.${state.error}`)}
        </p>
      )}
      <div>
        <button type="submit" className="primary" disabled={pending}>
          {pending ? t("saving") : t("submit")}
        </button>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        {t("version", { version: CONSENT_VERSION })}
      </p>
    </form>
  );
}
