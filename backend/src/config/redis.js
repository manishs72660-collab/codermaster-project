const { createClient } = require("redis");

const client = createClient({
  username: "default",
  password: process.env.REDISH_KEY || undefined,
  socket: {
    host: process.env.REDISH_HOST,
    port: Number(process.env.REDIS_PORT) || 15248,
  },
});

client.on("error", (err) => console.error("Redis Client Error:", err));

module.exports = client;