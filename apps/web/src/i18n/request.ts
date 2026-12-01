import { DEFAULT_TIMEZONE, isLocale, matchLocale } from "@gym-track/contracts";
import { getRequestConfig } from "next-intl/server";
import { cookies, headers } from "next/headers";
import { LOCALE_COOKIE } from "./config";

/**
 * next-intl without locale-prefixed URLs: the app is behind sign-in, so /en and /pt-BR
 * URLs add routing work without SEO value. The locale comes from a cookie (synced with
 * profiles.locale), falling back to the browser's Accept-Language header.
 */
export default getRequestConfig(async () => {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(fromCookie) ? fromCookie : matchLocale((await headers()).get("accept-language"));

  return {
    locale,
    // Dates are formatted with an explicit user timezone where shown; this is only the fallback.
    timeZone: DEFAULT_TIMEZONE,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
