const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const redisClient = require("../config/redis");
const rateLimits = require("../config/rateLimits");

const script = fs.readFileSync(path.join(__dirname, "endpointRateLimiter.lua"), "utf8");

const digest = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");

const createExpensiveRateLimiter = (operation) => {
  const limits = rateLimits[operation];
  if (!limits) throw new Error(`Unknown expensive operation rate limit: ${operation}`);

  return async (req, res, next) => {
    const userId = req.result?._id;
    if (!userId) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const ip = req.ip || req.socket?.remoteAddress;
    if (!ip) {
      return res.status(503).json({ message: "Unable to determine request identity for rate limiting" });
    }

    const keys = [
      `rate:${operation}:user:${digest(userId)}`,
      `rate:${operation}:ip:${digest(ip)}`,
    ];
    const args = [
      Math.floor(Date.now() / 1000).toString(),
      crypto.randomBytes(16).toString("hex"),
      limits.user.windowSeconds.toString(),
      limits.user.limit.toString(),
      limits.ip.windowSeconds.toString(),
      limits.ip.limit.toString(),
    ];

    try {
      const [allowed, retryAfter] = await redisClient.eval(script, { keys, arguments: args });
      if (Number(allowed) !== 1) {
        const retryAfterSeconds = Math.max(1, Number(retryAfter) || 1);
        res.set("Retry-After", String(retryAfterSeconds));
        return res.status(429).json({
          message: "Too many requests for this operation. Please try again later.",
          retryAfterSeconds,
        });
      }

      return next();
    } catch (err) {
      console.error("Expensive operation rate limiter unavailable:", {
        operation,
        error: err.message,
      });
      res.set("Retry-After", "1");
      return res.status(503).json({
        message: "Rate limiting is temporarily unavailable. Please retry shortly.",
      });
    }
  };
};

module.exports = createExpensiveRateLimiter;
