import { describe, expect, it } from "vitest";
import { resolveRedirect, ROUTES, type AccessState } from "@/lib/access";

const signedOut: AccessState = { signedIn: false };
const noConsent: AccessState = { signedIn: true, consent: "missing" };
const consented: AccessState = { signedIn: true, consent: "valid" };
const unknown: AccessState = { signedIn: true, consent: "unknown" };

describe("resolveRedirect", () => {
  describe("signed out", () => {
    it.each(["/", "/dashboard", "/consent", "/import", "/dashboard/anything"])("sends %s to login", (path) => {
      expect(resolveRedirect(path, signedOut)).toBe(ROUTES.login);
    });

    it("allows the login page", () => {
      expect(resolveRedirect("/login", signedOut)).toBeNull();
    });
  });

  describe("signed in without consent", () => {
    it.each(["/", "/login", "/dashboard", "/import", "/dashboard/week"])("sends %s to consent", (path) => {
      expect(resolveRedirect(path, noConsent)).toBe(ROUTES.consent);
    });

    it("allows the consent page", () => {
      expect(resolveRedirect("/consent", noConsent)).toBeNull();
    });
  });

  describe("signed in with consent", () => {
    it.each(["/", "/login", "/consent"])("sends %s to the dashboard", (path) => {
      expect(resolveRedirect(path, consented)).toBe(ROUTES.dashboard);
    });

    it("allows the dashboard and the import page", () => {
      expect(resolveRedirect("/dashboard", consented)).toBeNull();
      expect(resolveRedirect(ROUTES.import, consented)).toBeNull();
    });
  });

  describe("consent unknown (proxy, before the database check)", () => {
    it("lets app pages through so the page can check consent", () => {
      expect(resolveRedirect("/dashboard", unknown)).toBeNull();
      expect(resolveRedirect("/consent", unknown)).toBeNull();
    });

    it("sends signed-in users away from login", () => {
      expect(resolveRedirect("/login", unknown)).toBe(ROUTES.dashboard);
    });
  });

  describe("always allowed", () => {
    it.each([signedOut, noConsent, consented])("privacy, auth callback and API for %j", (state) => {
      expect(resolveRedirect("/privacy", state)).toBeNull();
      expect(resolveRedirect("/auth/callback", state)).toBeNull();
      expect(resolveRedirect("/api/ingest", state)).toBeNull();
    });
  });

  it("does not treat look-alike paths as public", () => {
    expect(resolveRedirect("/privacy-old", signedOut)).toBe(ROUTES.login);
    expect(resolveRedirect("/loginx", signedOut)).toBe(ROUTES.login);
  });
});
