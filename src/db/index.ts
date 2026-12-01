import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const connectionString =
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  "postgres://csagil_user:csagil_password@localhost:5432/csagil_db";

const isRemote =
  connectionString.includes("neon.tech") ||
  connectionString.includes("vercel-storage.com") ||
  connectionString.includes("supabase.co") ||
  connectionString.includes("pooler.supabase.com") ||
  connectionString.includes("sslmode=require") ||
  connectionString.includes("sslmode=verify-full") ||
  process.env.VERCEL === "1";

const isPooled =
  connectionString.includes("-pooler.") ||
  connectionString.includes("pooler.") ||
  connectionString.includes(":6543");

// For serverless Vercel / Neon pooler: disable prepared statements in transaction mode
const client = postgres(connectionString, {
  max: process.env.NODE_ENV === "production" ? 5 : 10,
  idle_timeout: 20,
  connect_timeout: 15,
  prepare: isPooled ? false : true,
  ssl: isRemote ? { rejectUnauthorized: false } : undefined,
});

export const db = drizzle(client, { schema });
export type Database = typeof db;
export * from "./schema";
