import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL nije podešen u Vercel Environment Variables.");

// Jedna kratkoživuća konekcija po serverless instanci.
const client = postgres(url, { max: 1, idle_timeout: 20, connect_timeout: 10, prepare: false });
export const db = drizzle(client, { schema });
export * from "./schema.ts";
