import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { newDb } from "pg-mem";

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createPool({ databaseUrl = process.env.DATABASE_URL, inMemory = false } = {}) {
  if (inMemory) {
    const memory = newDb();
    return {
      kind: "pg-mem",
      pool: new (memory.adapters.createPg().Pool)({}),
      exec: sql => memory.public.none(sql),
      close: async () => {}
    };
  }
  return { kind: "postgres", pool: new Pool({ connectionString: databaseUrl }), close: async () => {} };
}

export async function migrate(pool) {
  const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  await pool.query(sql);
}

export async function closePool(db) {
  if (db.kind === "postgres") await db.pool.end();
}
