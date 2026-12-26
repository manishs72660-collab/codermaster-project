// One place for the BullMQ (ioredis) connection settings
const connection = {
  host: process.env.REDISH_HOST,
  port: Number(process.env.REDIS_PORT) || 15248,
  username: "default",
  password: process.env.REDISH_KEY || undefined,
  maxRetriesPerRequest: null,
};

module.exports = connection;