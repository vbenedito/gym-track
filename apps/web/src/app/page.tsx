import { redirect } from "next/navigation";
import { ROUTES } from "@/lib/access";
import { guardPage } from "@/lib/session";

// "/" has no content: guardPage sends signed-out users to /login and others to /consent or /dashboard.
export default async function HomePage() {
  await guardPage(ROUTES.home);
  redirect(ROUTES.dashboard);
}
