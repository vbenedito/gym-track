import { CONSENT_VERSION } from "@gym-track/contracts";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Drift guard: public.has_consent() has the consent version as a SQL literal.
 * If CONSENT_VERSION changes without a migration that replaces has_consent(), this test fails.
 */
const migrationsDir = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));

describe("has_consent() consent version", () => {
  it("uses the same version as CONSENT_VERSION in the latest migration that defines it", () => {
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
    const definitions = files
      .map((file) => ({ file, sql: readFileSync(migrationsDir + file, "utf8") }))
      .filter(({ sql }) => /create (or replace )?function public\.has_consent\(\)/i.test(sql));
    expect(definitions.length).toBeGreaterThan(0);

    // The newest definition wins, like when migrations run in order.
    const latest = definitions[definitions.length - 1]!;
    const body = latest.sql.slice(latest.sql.search(/create (or replace )?function public\.has_consent\(\)/i));
    const match = /consent_version\s*=\s*'([^']+)'/.exec(body.slice(0, body.indexOf("$$;", body.indexOf("$$") + 2)));
    expect(match, `${latest.file} must compare consent_version with a literal`).not.toBeNull();
    expect(match![1]).toBe(CONSENT_VERSION);
  });
});
