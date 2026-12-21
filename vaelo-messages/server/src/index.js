const { makePool, migrate } = require("./db");
const { createApp } = require("./app");

async function start() {
  const pool = makePool();
  await migrate(pool);
  const app = createApp(pool);
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => {
    console.log(`Vaelo Messages listening on :${port} (${process.env.META_ACCESS_TOKEN ? "live Meta" : "mock Meta"} mode)`);
  });
}

start().catch((err) => {
  console.error("Failed to start:", err);
  process.exit(1);
});
