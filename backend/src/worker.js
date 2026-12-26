// Standalone worker process: npm run worker
require("dotenv").config();
require("node:dns/promises").setServers(["1.1.1.1", "8.8.8.8"]);

const main = require("./config/db");
const client = require("./config/redis");
const { startWorker } = require("./workers/submissionWorker");

(async () => {
  await Promise.all([client.connect(), main()]);
  const worker = startWorker();
  console.log("✅ Submission worker running");

  const stop = async () => {
    await worker.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
})().catch((err) => {
  console.error("❌ Worker failed to start:", err);
  process.exit(1);
});