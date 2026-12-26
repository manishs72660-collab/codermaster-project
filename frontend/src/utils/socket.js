import { io } from "socket.io-client";
import { store } from "../store/store"; // <-- adjust to wherever configureStore() lives
import axiosClient from "./axiosClient";

const socketUrl = import.meta.env.VITE_SOCKET_URL
  || import.meta.env.VITE_API_URL
  || (import.meta.env.PROD ? "https://codermaster-project.onrender.com" : "http://localhost:3000");
export const socketConfigured = Boolean(socketUrl);

const socket = io(socketUrl, {
  withCredentials: true,
  autoConnect: false, // server requires login, so connect only after auth
  transports: ["websocket", "polling"],
});

let lastEmittedUserId = null;

function emitOnline() {
  const { user } = store.getState().auth;
  if (user?._id && socket.connected) {
    socket.emit("user:online", { userId: user._id, role: user.role });
    
    // 🔥 STEP 4 ADDITION: User ko uske specific room me join karwao
    // Taaki BullMQ Worker result bhej sake aur multi-server setup me message sync rahe
    socket.emit("join_user_room", { userId: user._id });
    
    lastEmittedUserId = user._id;
  }
}

function emitOffline(userId) {
  if (userId && socket.connected) {
    socket.emit("user:offline", { userId });
  }
}

let triedRefresh = false;

socket.on("connect", () => {
  triedRefresh = false;
  console.log("✅ Socket connected:", socket.id);
  emitOnline(); // handles first connect AND reconnects after drops
});

socket.on("connect_error", (error) => {
  console.error("❌ Socket connection error:", error.message);

  // Refresh through the axios interceptor (avoids two parallel refresh calls)
  if (error.message === "TOKEN_EXPIRED" && !triedRefresh) {
    triedRefresh = true;
    axiosClient.get("/auth/check").then(() => socket.connect()).catch(() => {});
  }
});

socket.on("disconnect", (reason) => {
  console.log("🔴 Socket disconnected:", reason);
  lastEmittedUserId = null;
});

// Tracks auth state transitions:
// - null -> user  => user just logged in (or was already logged in when
//   the socket connected) => emit user:online
// - user -> null  => user just logged out while the socket is still open
//   (tab stayed open) => emit user:offline BEFORE we lose the id
let currentUserId = null;

function syncWithAuth() {
  const userId = store.getState().auth.user?._id || null;
  if (userId === currentUserId) return;

  // logout or account switch: drop the old authenticated connection
  if (currentUserId) {
    emitOffline(currentUserId);
    socket.disconnect();
    lastEmittedUserId = null;
  }

  currentUserId = userId;
  if (userId && socketConfigured) socket.connect();
}

store.subscribe(syncWithAuth);
syncWithAuth();

export default socket;