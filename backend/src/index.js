require("dotenv").config();

require("node:dns/promises").setServers(["1.1.1.1", "8.8.8.8"]);

const express = require("express");
const { createServer } = require("http");
const { Server } = require("socket.io");

const main = require("./config/db");
const authRouter = require("./routes/auth");
const cookieparser = require("cookie-parser");
const rateLimiter = require("./middleware/ratelimitor");
const client = require("./config/redis");

// 🔥 STEP 4: Socket.io Redis Adapter import
const { createAdapter } = require("@socket.io/redis-adapter");

const problemRouter = require("./routes/problemCreator");
const submitroute = require("./routes/submitroute");
const airoute = require("./routes/aichat");
const videoRouter = require("./routes/videocreator");
const duelRouter = require("./routes/duelroute");
const contestRouter = require("./routes/Contestroute");

const initializeSocket = require("./socket/index");

const { startWorker } = require("./workers/submissionWorker");
const { QUEUE_NAME, submissionQueue } = require("./queues/submissionQueue");

const adminListRouter = require("./routes/onlineadmin");
const chatrouter = require("./routes/chatroute");
const postrouter = require("./routes/solutionpost");
const collagerouter = require("./routes/Collegeroutes");
const profileRouter = require("./routes/profileRoute");
const communityRouter = require("./routes/Communityroute");
const discussionRouter = require("./routes/Discussionrouter");
const mcqrouter = require("./routes/Mcqcontest");
const designProblemRoutes = require("./routes/designProblemRoutes");
const designSubmissionRoutes = require("./routes/designSubmissionRoutes");
const compilerRouter = require("./routes/Compilerroutes");
const cors = require("cors");

const app = express();
// Behind Render's proxy: use the real client IP for rate limiting
app.set("trust proxy", 1);
const httpServer = createServer(app);

// =========================================================
// CORS
// =========================================================
const normalizeOrigin = (origin) => origin.trim().replace(/\/+$/, "");
const allowedOrigins = new Set([
  "http://localhost:5173",
  "https://codemaster-frontend-ruddy.vercel.app",
  "https://codermaster-project.vercel.app",
  process.env.FRONTEND_URL,
].filter(Boolean).map(normalizeOrigin));

const corsOptions = {
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.has(normalizeOrigin(origin))) {
      return callback(null, true);
    }

    console.log("❌ CORS blocked:", origin);
    return callback(null, false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "x-socket-id"],
  optionsSuccessStatus: 204,
};

app.use(cors(corsOptions));

// =========================================================
// HEALTH CHECK
// =========================================================
app.get("/", (req, res) => {
  res.status(200).json({ status: "Server is running" });
});

// =========================================================
// SOCKET.IO SETUP + REDIS ADAPTER
// =========================================================
const io = new Server(httpServer, { cors: corsOptions });

// 🔥 STEP 4: Redis Adapter Setup
const pubClient = client.duplicate();
const subClient = client.duplicate();

// Error handling (taaki server crash na ho agar Redis down ho)
pubClient.on("error", (err) => console.error("Redis PubClient Error:", err));
subClient.on("error", (err) => console.error("Redis SubClient Error:", err));

// Connect both adapter clients before the API starts accepting submissions.
const socketAdapterReady = Promise.all([pubClient.connect(), subClient.connect()]).then(() => {
  io.adapter(createAdapter(pubClient, subClient));
  console.info("[socket] Redis adapter ready");
  return true;
}).catch((err) => {
  console.error("[socket] Redis adapter failed to connect:", err.message);
  return false;
});

// Worker ko globally io instance chahiye result emit karne ke liye
global.io = io; 

// =========================================================
// EXPRESS MIDDLEWARE
// =========================================================
app.use(express.json());
app.use(cookieparser());
// app.use(rateLimiter); // (Tera rate limiter)
app.set("io", io);

// =========================================================
// SOCKET DEBUG & JOIN ROOM
// =========================================================
io.on("connection", (socket) => {
  console.log("=================================");
  console.log("✅ SOCKET CONNECTED:", socket.id);
  console.log("=================================");

  // 🔥 Frontend jab connect hoga, tab apna userId bhejega.
  // Hum usko uske userId wale room me daal denge. 
  // Agar user multiple tabs kholta hai, toh sab isi room me honge.
  socket.on("join_user_room", () => {
    // userId is set by the auth middleware in socket/index.js
    const room = `user-${socket.userId}`;
    socket.join(room);
    console.info("[socket] user room joined", { userId: socket.userId, room });
  });

  socket.on("disconnect", (reason) => {
    console.log("🔴 SOCKET DISCONNECTED:", socket.id, reason);
  });
});

// =========================================================
// ROUTES
// =========================================================
app.use("/auth", rateLimiter, authRouter);
app.use("/problem", problemRouter);
app.use("/code", submitroute);
app.use("/ai", airoute);
app.use("/video", videoRouter);
app.use("/duel", duelRouter);
app.use("/contest", contestRouter);
app.use("/api", adminListRouter);
app.use("/chat", chatrouter);
app.use("/solution", postrouter);
app.use("/collage", collagerouter);
app.use("/profile", profileRouter);
app.use("/community", communityRouter);
app.use("/discuss", discussionRouter);
app.use("/mcq-contest", mcqrouter);
app.use("/design", designSubmissionRoutes);
app.use("/designprolem", designProblemRoutes);
app.use("/design-problem", designProblemRoutes);
app.use("/compiler", compilerRouter);

// =========================================================
// INITIALIZE SOCKET EVENTS (Tera purana socket logic)
// =========================================================
initializeSocket(io);

// =========================================================
// DATABASE + REDIS + SERVER
// =========================================================
const InitlizeConnection = async () => {
  try {
    const [, , adapterReady] = await Promise.all([
      client.connect(),
      main(),
      socketAdapterReady,
    ]);

    await submissionQueue.waitUntilReady();
    console.info("[startup] database, Redis, and submission queue ready", {
      queue: QUEUE_NAME,
    });
    if (!adapterReady) {
      console.error("[startup] Socket.IO Redis adapter unavailable; submission status polling remains available");
    }

    let worker = null;
    if (String(process.env.RUN_WORKER).toLowerCase() !== "false") {
      worker = startWorker();
      await worker.waitUntilReady();
    } else {
      console.info("[worker] disabled in API process; expecting a separate worker", {
        queue: QUEUE_NAME,
      });
    }

    const PORT = process.env.PORT || 3000;

    httpServer.listen(PORT, () => {
      console.info("[startup] API listening", { port: PORT });
    });

  } catch (err) {
    console.error("[startup] server initialization failed:", err);
    process.exit(1);
  }
};

InitlizeConnection();

module.exports = { io };