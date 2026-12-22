import { createPool, migrate, closePool } from "./db.js";
import { createApp } from "./app.js";

const port = Number(process.env.PORT || 8080);
const db = createPool();
await migrate(db.pool);
const app = createApp(db.pool);
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Rehla API listening on http://0.0.0.0:${port}`);
});

async function shutdown(signal) {
  console.log(`Received ${signal}; shutting down`);
  server.close(async () => {
    await closePool(db);
    process.exit(0);
  });
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
