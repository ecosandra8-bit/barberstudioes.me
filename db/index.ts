import { drizzle as netlifyDrizzle } from "drizzle-orm/netlify-db";
import { drizzle as postgresDrizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

export class DatabaseConfigurationError extends Error {}

export function isDatabaseConfigured() {
  return Boolean(process.env.DATABASE_URL || process.env.NETLIFY_DB_URL);
}

function createDatabase() {
  if (process.env.DATABASE_URL || process.env.VERCEL) {
    const connectionString = process.env.DATABASE_URL || process.env.NETLIFY_DB_URL;
    if (!connectionString) throw new DatabaseConfigurationError("Database is not configured");
    // A real PostgreSQL pool preserves the transactions/advisory locks used for bookings.
    const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 10_000 });
    return postgresDrizzle({ client: pool, schema });
  }
  if (!process.env.NETLIFY_DB_URL) throw new DatabaseConfigurationError("Database is not configured");
  return netlifyDrizzle({ schema });
}

// Do not connect during build/import: session/login routes must still return useful
// responses when deployment configuration is incomplete.
let instance: ReturnType<typeof createDatabase> | undefined;
export const db = new Proxy({} as ReturnType<typeof createDatabase>, {
  get(_target, key) {
    const database = instance ??= createDatabase();
    const value = Reflect.get(database, key);
    return typeof value === "function" ? value.bind(database) : value;
  },
});
export * from "./schema.ts";
