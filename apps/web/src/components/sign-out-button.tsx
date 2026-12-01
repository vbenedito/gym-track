import { getTranslations } from "next-intl/server";
import { signOutAction } from "./actions";

export async function SignOutButton() {
  const t = await getTranslations("common");
  return (
    <form action={signOutAction}>
      <button type="submit" className="link small">
        {t("signOut")}
      </button>
    </form>
  );
}
