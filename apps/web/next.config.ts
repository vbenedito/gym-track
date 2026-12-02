import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@gym-track/contracts", "@gym-track/db", "@gym-track/healthkit-mapper"],
};

export default withNextIntl(nextConfig);
