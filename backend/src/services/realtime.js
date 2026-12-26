// Publishes Socket.io events through Redis, so it works from the API process
// and from a separate worker process.
const { Emitter } = require("@socket.io/redis-emitter");
const client = require("../config/redis");

let emitter;
const emit = (room, event, payload) => {
  emitter = emitter || new Emitter(client);
  // JSON round trip turns ObjectIds and Dates into plain strings
  emitter.to(room).emit(event, JSON.parse(JSON.stringify(payload)));
};

module.exports = { emit };