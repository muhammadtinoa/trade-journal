import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

// JOURNAL_TARGET=cloudflare builds for Cloudflare Workers (see docs/cloudflare.md):
// better-sqlite3 is bundled as a shim over the Durable Object's SQLite instead of being
// left external (it is on Next's built-in server externals list).
const cloudflare = process.env.JOURNAL_TARGET === "cloudflare";
const sqliteShim = fileURLToPath(new URL("./src/cloudflare/sqlite-shim.ts", import.meta.url));

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@luxalgo/journal-core", "@luxalgo/journal-importers"],
  serverExternalPackages: cloudflare ? [] : ["better-sqlite3"],
  env: cloudflare ? { JOURNAL_TARGET: "cloudflare" } : {},
  // Runtime journal files belong on the user's disk, never in a deployable bundle.
  outputFileTracingExcludes: {
    "/*": ["./data/**/*", "../../outputs/**/*", "../../.runtime-backup*/**/*"],
  },
  ...(cloudflare && {
    webpack: (config) => {
      config.resolve.alias = { ...config.resolve.alias, "better-sqlite3$": sqliteShim };
      const bundled = (request?: string) => request === "better-sqlite3";
      config.externals = [config.externals]
        .flat()
        .filter(Boolean)
        .map((external: unknown) =>
          typeof external === "function"
            ? (data: { request?: string }, callback?: unknown) =>
                bundled(data.request)
                  ? typeof callback === "function"
                    ? callback()
                    : Promise.resolve(undefined)
                  : external(data, callback)
            : external,
        );
      return config;
    },
  }),
};

export default nextConfig;
