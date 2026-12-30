const { Worker, UnrecoverableError } = require("bullmq");
const connection = require("../config/queueConnection");
const { QUEUE_NAME, submissionQueue, deadLetterQueue } = require("../queues/submissionQueue");
const processors = require("../services/processors");
const { OnlineCompilerError } = require("../services/onlineCompiler");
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

      console.error("[worker] pending submission has no live job", {
        submissionId: String(doc._id),
        jobId: job?.id || `${name}-${doc._id}`,
        jobName: name,
        queueState: state || "missing",
      });
      await processors.onFinalFailure(name, {
        submissionId: doc._id,
        userId: String(doc.userId),
        jobId: job?.id || `${name}-${doc._id}`,
      });
    }
  }
}

function startWorker() {
  const concurrency = Number(process.env.WORKER_CONCURRENCY) || 5;
  const worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      const trace = {
        submissionId: job.data?.submissionId ? String(job.data.submissionId) : null,
        jobId: job.id,
        jobName: job.name,
      };
      console.info("[worker] job started", trace);
      const processor = processors[job.name];
      if (!processor) {
        console.error("[worker] unknown job type", trace);
        throw new Error(`Unknown job type: ${job.name}`);
      }
      try {
        const result = await processor(job.data, job);
        console.info("[worker] job processor completed", trace);
        return result;
      } catch (error) {
        console.error("[worker] job processor failed", {
          ...trace,
          attemptsMade: job.attemptsMade,
          maxAttempts: job.opts.attempts,
          error: error.message,
        });
        if (error instanceof OnlineCompilerError && !error.retryable) {
          throw new UnrecoverableError(error.message);
        }
        throw error;
      }
    },
    { connection, concurrency }
  );

  worker.on("ready", () => {
    console.info("[worker] ready", { queue: QUEUE_NAME, concurrency });
  });
  worker.on("completed", (job) => {
    console.info("[worker] job completed", {
      submissionId: job.data?.submissionId ? String(job.data.submissionId) : null,
      jobId: job.id,
      jobName: job.name,
    });
  });
  worker.on("failed", async (job, err) => {
    const trace = {
      submissionId: job?.data?.submissionId ? String(job.data.submissionId) : null,
      jobId: job?.id || null,
      jobName: job?.name || null,
      attemptsMade: job?.attemptsMade,
      maxAttempts: job?.opts?.attempts,
      error: err.message,
    };
    console.error("[worker] job failed", trace);
    if (!job || (!(err instanceof UnrecoverableError) && job.attemptsMade < job.opts.attempts)) return;
    try {
      await deadLetterQueue.add(job.name, { ...job.data, reason: err.message });
      const reason = err instanceof OnlineCompilerError || err instanceof UnrecoverableError
        ? err.message
        : null;
      console.error("[worker] job exhausted retries; dead-lettering", trace);
      await processors.onFinalFailure(job.name, { ...job.data, jobId: job.id }, reason);
    } catch (e) {
      console.error("[worker] dead-letter handling failed", { ...trace, error: e.message });
    }
  });
  worker.on("error", (err) => console.error("[worker] worker error:", err.message));
  worker.on("stalled", (jobId) => console.error("[worker] job stalled", { jobId }));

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