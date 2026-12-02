import type { Locale } from "@gym-track/contracts";
import type messages from "../../messages/en.json";

// Makes message keys type-checked: t("login.title") compiles, t("login.typo") does not.
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof messages;
  }
}
