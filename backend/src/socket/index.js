const client = require("../config/redis");
const ChatRequest = require("../models/chatrequest");
const Message = require("../models/message");
const DuelRoom = require("../models/DuelRoom");
const User = require("../models/Userschema");
const jwt = require("jsonwebtoken");

const pendingTimeouts = {}; // { chatRequestId: timeoutHandle }
const spectatorRooms = {};  // { roomCode: Set of spectator socket ids }

// Shared cleanup used by both the explicit "user:offline" event (logout
// while the tab stays open) and the "disconnect" event (tab closed /
// connection dropped). Keeping this in one place avoids the two paths
// drifting apart.
async function clearPresence(io, socket, userId, role) {
  try {
    await client.hDel("online_users", userId);

    if (role === "CollageAdmin" || role === "Admin") {
      await client.sRem("online_admins", userId);
      io.emit("admin:status_update", { userId, status: "offline" });
      await client.del(`admin_busy:${userId}`);
    }
  } catch (err) {
    console.error("clearPresence error:", err);
  }
}

// ---------- Authentication ----------
const readCookie = (header, name) => {
  const match = (header || "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
};

async function authenticate(socket, next) {
  try {
    const cookies = socket.handshake.headers.cookie;
    const token = readCookie(cookies, "accessToken");

    if (!token) {
      const canRefresh = readCookie(cookies, "refreshToken");
      return next(new Error(canRefresh ? "TOKEN_EXPIRED" : "UNAUTHORIZED"));
    }
    if (await client.exists(`token:${token}`)) return next(new Error("UNAUTHORIZED"));

    const { _id } = jwt.verify(token, process.env.JWT_KEY);
    const user = await User.findById(_id).select("firstName role");
    if (!user) return next(new Error("UNAUTHORIZED"));

    // Identity comes only from the verified token, never from event payloads
    socket.userId = user._id.toString();
    socket.role = user.role;
    socket.firstName = user.firstName;
    next();
  } catch (err) {
    next(new Error(err.name === "TokenExpiredError" ? "TOKEN_EXPIRED" : "UNAUTHORIZED"));
  }
}

// ---------- Authorization helpers ----------
async function getMyChat(socket, chatRequestId) {
  const chat = await ChatRequest.findById(chatRequestId);
  if (!chat) return null;
  const mine = [chat.userId, chat.adminId].some((id) => id.toString() === socket.userId);
  return mine ? chat : null;
}

async function isDuelPlayer(socket, roomCode) {
  socket.duelRooms = socket.duelRooms || new Set();
  if (socket.duelRooms.has(roomCode)) return true;

  const found = await DuelRoom.exists({
    roomCode: String(roomCode),
    $or: [{ "player1.userId": socket.userId }, { "player2.userId": socket.userId }],
  });
  if (found) socket.duelRooms.add(roomCode);
  return Boolean(found);
}

function initializeSocket(io) {
  io.use(authenticate);

  io.on("connection", (socket) => {
    console.log("Socket connected:", socket.id);

    // ================= STAGE 1: presence =================
    socket.on("user:online", async () => {
      try {
        const { userId, role } = socket;

        await client.hSet("online_users", userId, socket.id);

        if (role === "CollageAdmin" || role === "Admin") {
          await client.sAdd("online_admins", userId);
          io.emit("admin:status_update", { userId, status: "online" });
        }
      } catch (err) {
        console.error("user:online error:", err);
      }
    });

    // Explicit logout while the socket connection is still open (user
    // logged out but didn't close the tab). Mirrors the disconnect
    // cleanup below, but does NOT disconnect the socket itself - the
    // tab may log in as someone else next.
    socket.on("user:offline", async () => {
      try {
        await clearPresence(io, socket, socket.userId, socket.role);
      } catch (err) {
        console.error("user:offline error:", err);
      }
    });

    // ================= STAGE 2: chat request flow (unchanged) =================

    socket.on("chat:request", async ({ adminId }) => {
      try {
        const userId = socket.userId;
        if (userId === adminId) {
          socket.emit("chat:request_failed", { reason: "You can't request a chat with yourself" });
          return;
        }

        const adminSocketId = await client.hGet("online_users", adminId);
        if (!adminSocketId) {
          socket.emit("chat:request_failed", { reason: "Admin is no longer online" });
          return;
        }

        const adminBusy = await client.get(`admin_busy:${adminId}`);
        if (adminBusy) {
          socket.emit("chat:request_failed", { reason: "Admin is currently in another chat" });
          return;
        }

        const chatRequest = await ChatRequest.create({ userId, adminId, status: "pending" });

        io.to(adminSocketId).emit("chat:incoming_request", {
          chatRequestId: chatRequest._id,
          userId,
        });

        socket.emit("chat:request_sent", { chatRequestId: chatRequest._id });

        pendingTimeouts[chatRequest._id] = setTimeout(async () => {
          const fresh = await ChatRequest.findById(chatRequest._id);
          if (fresh && fresh.status === "pending") {
            fresh.status = "expired";
            await fresh.save();
            socket.emit("chat:request_expired", { chatRequestId: chatRequest._id });
            io.to(adminSocketId).emit("chat:request_expired", { chatRequestId: chatRequest._id });
          }
          delete pendingTimeouts[chatRequest._id];
        }, 45000);

      } catch (err) {
        console.error("chat:request error:", err);
        socket.emit("chat:request_failed", { reason: "Server error" });
      }
    });

    socket.on("chat:respond", async ({ chatRequestId, accept }) => {
      try {
        const chatRequest = await ChatRequest.findById(chatRequestId);
        if (!chatRequest || chatRequest.status !== "pending") return;
        if (chatRequest.adminId.toString() !== socket.userId) return;

        if (pendingTimeouts[chatRequestId]) {
          clearTimeout(pendingTimeouts[chatRequestId]);
          delete pendingTimeouts[chatRequestId];
        }

        const userSocketId = await client.hGet("online_users", chatRequest.userId.toString());
        const requesterSocket = userSocketId ? io.sockets.sockets.get(userSocketId) : null;

        if (accept) {
          chatRequest.status = "accepted";
          await chatRequest.save();

          const roomName = `chat-${chatRequest._id}`;
          socket.join(roomName);
          requesterSocket?.join(roomName);

          await client.set(`admin_busy:${chatRequest.adminId}`, roomName);

          const payload = { chatRequestId, roomName };

          io.to(roomName).emit("chat:started", payload);

          if (userSocketId) {
            io.to(userSocketId).emit("chat:started", payload);
          }
        } else {
          chatRequest.status = "declined";
          await chatRequest.save();
          if (userSocketId) {
            io.to(userSocketId).emit("chat:request_declined", { chatRequestId });
          }
        }
      } catch (err) {
        console.error("chat:respond error:", err);
      }
    });

    socket.on("chat:join_room", async ({ roomName }) => {
      try {
        const chatRequestId = String(roomName).replace(/^chat-/, "");
        const chat = await getMyChat(socket, chatRequestId);
        if (chat) socket.join(`chat-${chat._id}`);
      } catch (err) {
        console.error("chat:join_room error:", err);
      }
    });

    socket.on("chat:message", async ({ chatRequestId, text }) => {
      try {
        if (typeof text !== "string" || !text.trim()) return;

        const chat = await getMyChat(socket, chatRequestId);
        if (!chat || chat.status !== "accepted") return;

        const message = await Message.create({
          chatRequestId,
          senderId: socket.userId,
          text: text.trim(),
        });

        io.to(`chat-${chat._id}`).emit("chat:message", {
          _id: message._id,
          senderId: socket.userId,
          text: message.text,
          createdAt: message.createdAt,
        });
      } catch (err) {
        console.error("chat:message error:", err);
      }
    });

    socket.on("chat:end", async ({ chatRequestId }) => {
      try {
        const chat = await getMyChat(socket, chatRequestId);
        if (!chat) return;

        chat.status = "ended";
        await chat.save();
        await client.del(`admin_busy:${chat.adminId}`);
        io.to(`chat-${chat._id}`).emit("chat:ended");
      } catch (err) {
        console.error("chat:end error:", err);
      }
    });

    // ================= DUEL: core (unchanged) =================

    socket.on("duel:join_room", ({ roomCode }) => {
      socket.join(roomCode);
      socket.to(roomCode).emit("duel:opponent_joined", { userId: socket.userId });
    });

    socket.on("duel:ready", async ({ roomCode }) => {
      try {
        if (!(await isDuelPlayer(socket, roomCode))) return;
        socket.to(roomCode).emit("duel:opponent_ready", { userId: socket.userId });
      } catch (err) {
        console.error("duel:ready error:", err);
      }
    });

    socket.on("duel:progress", async ({ roomCode, testCasesPassed, total }) => {
      try {
        if (!(await isDuelPlayer(socket, roomCode))) return;
        socket.to(roomCode).emit("duel:opponent_progress", {
          userId: socket.userId,
          testCasesPassed,
          total,
          percent: total ? Math.round((testCasesPassed / total) * 100) : 0
        });
      } catch (err) {
        console.error("duel:progress error:", err);
      }
    });

    // DUEL CHAT — live-only, no persistence, scoped to roomCode (players + spectators)
    socket.on("duel:chat_message", ({ roomCode, text }) => {
      if (typeof text !== "string" || !text.trim() || !socket.rooms.has(roomCode)) return;
      io.to(roomCode).emit("duel:chat_message", {
        userId: socket.userId,
        name: socket.firstName || "Player",
        text: text.trim().slice(0, 500),
        createdAt: new Date()
      });
    });

    // LIVE CODE STREAM — relayed only to spectators, and only from real players
    socket.on("duel:code_update", async ({ roomCode, code, language }) => {
      try {
        if (!(await isDuelPlayer(socket, roomCode))) return;
        io.to(`spec-${roomCode}`).emit("duel:opponent_code_update", {
          userId: socket.userId, code, language
        });
      } catch (err) {
        console.error("duel:code_update error:", err);
      }
    });

    // SPECTATOR MODE — any logged-in user can watch a room live.
    // Spectators join BOTH the main roomCode room (for progress/chat/finish
    // events) and a dedicated spec-{roomCode} room (for the live code feed),
    // so code updates never leak into the roomCode broadcast the players share.
    socket.on("duel:spectate_join", async ({ roomCode }) => {
      try {
        const userId = socket.userId;
        // A player must not spectate their own duel (they would see opponent code)
        if (await isDuelPlayer(socket, roomCode)) return;
        socket.join(roomCode);
        socket.join(`spec-${roomCode}`);
        socket.isSpectator = true;
        socket.spectatingRoom = roomCode;

        if (!spectatorRooms[roomCode]) spectatorRooms[roomCode] = new Set();
        spectatorRooms[roomCode].add(socket.id);

        socket.to(roomCode).emit("duel:spectator_joined", { userId });
        io.to(roomCode).emit("duel:spectator_count", { count: spectatorRooms[roomCode].size });
      } catch (err) {
        console.error("duel:spectate_join error:", err);
      }
    });

    socket.on("duel:spectate_leave", ({ roomCode }) => {
      try {
        const userId = socket.userId;
        socket.leave(roomCode);
        socket.leave(`spec-${roomCode}`);
        if (spectatorRooms[roomCode]) {
          spectatorRooms[roomCode].delete(socket.id);
          io.to(roomCode).emit("duel:spectator_count", { count: spectatorRooms[roomCode].size });
        }
        socket.isSpectator = false;
        socket.spectatingRoom = null;
      } catch (err) {
        console.error("duel:spectate_leave error:", err);
      }
    });

    // ================= CONTEST (unchanged) =================

    socket.on("contest:join", ({ contestId }) => {
      socket.join(`contest-${contestId}`);
    });

    socket.on("contest:leave", ({ contestId }) => {
      socket.leave(`contest-${contestId}`);
    });

    socket.on("disconnecting", () => {
      const rooms = [...socket.rooms];
      rooms.forEach((room) => {
        if (!(socket.isSpectator && (socket.spectatingRoom === room || room === `spec-${socket.spectatingRoom}`))) {
          socket.to(room).emit("duel:opponent_left");
        }
      });
    });

    // ================= disconnect cleanup =================
    socket.on("disconnect", async () => {
      console.log("Socket disconnected:", socket.id);
      try {
        if (socket.isSpectator && socket.spectatingRoom && spectatorRooms[socket.spectatingRoom]) {
          spectatorRooms[socket.spectatingRoom].delete(socket.id);
          io.to(socket.spectatingRoom).emit("duel:spectator_count", {
            count: spectatorRooms[socket.spectatingRoom].size
          });
        }

        if (socket.userId) {
          await clearPresence(io, socket, socket.userId, socket.role);
        }
      } catch (err) {
        console.error("disconnect cleanup error:", err);
      }
    });
  });
}

module.exports = initializeSocket;