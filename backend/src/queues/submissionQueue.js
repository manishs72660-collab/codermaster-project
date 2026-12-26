const { Queue } = require("bullmq");
const connection = require("../config/queueConnection");

const QUEUE_NAME = "code-submission";

const submissionQueue = new Queue(QUEUE_NAME, {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: { age: 3600, count: 5000 }, // results are polled from here
    removeOnFail: { age: 86400 },
  },
});

// Jobs that failed every retry are kept here for inspection and replay
const deadLetterQueue = new Queue("code-submission-dlq", { connection });

module.exports = { QUEUE_NAME, submissionQueue, deadLetterQueue };