const { Worker } = require("bullmq");
const connection = require("../config/queueConnection");
const { QUEUE_NAME, submissionQueue, deadLetterQueue } = require("../queues/submissionQueue");
const processors = require("../services/processors");
const Submission = require("../models/Submission");
const ContestSubmission = require("../models/ContestSubmission");

const STUCK_AFTER_MS = 10 * 60 * 1000;

// Safety net: submissions left "pending" with no live job get marked as error
async function sweepStuck() {
  const before = new Date(Date.now() - STUCK_AFTER_MS);
  for (const [name, Model] of [["practice", Submission], ["contest", ContestSubmission]]) {
    const stuck = await Model.find({ status: "pending", createdAt: { $lt: before } })
      .select("_id userId")
      .limit(100);

    for (const doc of stuck) {
      const job = await submissionQueue.getJob(`${name}-${doc._id}`);
      const state = job && (await job.getState());
      if (["waiting", "active", "delayed", "prioritized"].includes(state)) continue;

      await processors.onFinalFailure(name, {
        submissionId: doc._id,
        userId: String(doc.userId),
      });
    }
  }
}

function startWorker() {
  const worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      const processor = processors[job.name];
      if (!processor) throw new Error(`Unknown job type: ${job.name}`);
      return processor(job.data);
    },
    { connection, concurrency: Number(process.env.WORKER_CONCURRENCY) || 5 }
  );

  worker.on("failed", async (job, err) => {
    console.error(`Job ${job?.id} failed:`, err.message);
    if (!job || job.attemptsMade < job.opts.attempts) return; // will retry
    try {
      await deadLetterQueue.add(job.name, { ...job.data, reason: err.message });
      await processors.onFinalFailure(job.name, job.data);
    } catch (e) {
      console.error("Dead-letter handling failed:", e.message);
    }
  });
  worker.on("error", (err) => console.error("Worker error:", err.message));

  const sweeper = setInterval(
    () => sweepStuck().catch((e) => console.error("Sweeper error:", e.message)),
    5 * 60 * 1000
  );

  // Graceful shutdown: stop the sweeper and wait for running jobs
  worker.shutdown = async () => {
    clearInterval(sweeper);
    await worker.close();
  };
  return worker;
}

module.exports = { startWorker, sweepStuck };