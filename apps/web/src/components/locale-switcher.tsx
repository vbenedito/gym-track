"use client";

import { SUPPORTED_LOCALES } from "@gym-track/contracts";
import { useLocale, useTranslations } from "next-intl";
import { useTransition } from "react";
import { setLocaleAction } from "./actions";

export function LocaleSwitcher() {
  const t = useTranslations("common");
  const locale = useLocale();
  const [pending, startTransition] = useTransition();

  return (
    <label className="small">
      <span className="muted" style={{ marginRight: 8, fontWeight: 400 }}>
        {t("language")}
      </span>
      <select
        name="locale"
        value={locale}
        disabled={pending}
        onChange={(event) => {
          const formData = new FormData();
          formData.set("locale", event.target.value);
          startTransition(() => setLocaleAction(formData));
        }}
      >
        {SUPPORTED_LOCALES.map((option) => (
          <option key={option} value={option}>
            {t(`languages.${option}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
