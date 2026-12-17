import { Pool } from "pg";

declare global {
  var stressPool: Pool | undefined;
}

export const pool =
  globalThis.stressPool ??
  new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 30,
    idleTimeoutMillis: 30000
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.stressPool = pool;
}
