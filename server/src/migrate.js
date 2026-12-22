import { createPool, migrate, closePool } from "./db.js";

const db = createPool();
try {
  await migrate(db.pool);
  console.log("Database migration completed");
} finally {
  await closePool(db);
}
