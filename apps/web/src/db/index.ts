import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { openJournalDatabase } from "./bootstrap";

export const dataDir = (): string => process.env.JOURNAL_DATA_DIR ?? join(process.cwd(), "data");

const globalForDb = globalThis as unknown as { __journalDb?: ReturnType<typeof createDb> };

const createDb = () => {
  const dir = dataDir();
  // Cloudflare build: the database lives in the JournalStore Durable Object, not on disk.
  if (process.env.JOURNAL_TARGET !== "cloudflare") mkdirSync(dir, { recursive: true });
  return drizzle(openJournalDatabase(join(dir, "journal.db")), { schema });
};

const getDb = () => globalForDb.__journalDb ?? (globalForDb.__journalDb = createDb());

/**
 * Singleton across Next dev hot reloads. Cloudflare builds open it on first use, since the
 * Durable Object storage only exists while a request is served (not during `next build`).
 */
export const db: ReturnType<typeof createDb> =
  process.env.JOURNAL_TARGET === "cloudflare"
    ? new Proxy({} as ReturnType<typeof createDb>, {
        get(_, property) {
          const target = getDb();
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      })
    : getDb();

export * from "./schema";
