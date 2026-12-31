const userWindow = 60;
const userLimit = 6;
const ipWindow = 60 * 60;
const ipLimit = 100;

module.exports = Object.freeze({
  contestSubmission: Object.freeze({
    user: Object.freeze({ limit: userLimit, windowSeconds: userWindow }),
    ip: Object.freeze({ limit: ipLimit, windowSeconds: ipWindow }),
  }),
  duelSubmission: Object.freeze({
    user: Object.freeze({ limit: userLimit, windowSeconds: userWindow }),
    ip: Object.freeze({ limit: ipLimit, windowSeconds: ipWindow }),
  }),
  compilerRun: Object.freeze({
    user: Object.freeze({ limit: userLimit, windowSeconds: userWindow }),
    ip: Object.freeze({ limit: ipLimit, windowSeconds: ipWindow }),
  }),
  aiSolve: Object.freeze({
    user: Object.freeze({ limit: userLimit, windowSeconds: userWindow }),
    ip: Object.freeze({ limit: ipLimit, windowSeconds: ipWindow }),
  }),
});
