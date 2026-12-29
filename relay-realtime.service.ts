const { createAdapter } = require("@socket.io/redis-adapter");
const { redis } = require("./redis");

module.exports = {
  attachRelay(io) {
    if (!redis) return;
    const pub = redis.duplicate();
    const sub = redis.duplicate();
    pub.on("error", (e) => console.error("Redis pub:", e.message));
    sub.on("error", (e) => console.error("Redis sub:", e.message));
    io.adapter(createAdapter(pub, sub));
  },
};