const Redis = require("ioredis");

const redis = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, { family: 0 })
  : null;
redis?.on("error", (e) => console.error("Redis:", e.message));

// ek waqt mein ek hi server ko milta hai
async function lock(name: string, ms: number) {
  if (!redis) return true;
  return (await redis.set("serverroom:lock:" + name, "1", "PX", ms, "NX")) === "OK";
}

redis?.on("ready", () => console.log("Redis connected"));
module.exports = { redis, lock };