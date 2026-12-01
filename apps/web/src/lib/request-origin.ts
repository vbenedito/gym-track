import "server-only";
import { headers } from "next/headers";

/**
 * Origin of the current request, e.g. https://gym-track-git-feat-x.vercel.app.
 * Used to build the magic link redirect, so preview deployments work without extra config.
 * Supabase only accepts redirect URLs from its allow list, so a forged header can't redirect elsewhere.
 */
export async function getRequestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) throw new Error("Cannot determine request host");
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}`;
}
