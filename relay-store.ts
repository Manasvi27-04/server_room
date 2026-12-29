const { MongoClient } = require("mongodb");
const { redis } = require("./redis");

const mongo = process.env.MONGO_URL ? new MongoClient(process.env.MONGO_URL) : null;
const done = new Set<string>();

async function setPresence(code: string, ids: string[]) {
  if (redis) await redis.set("serverroom:presence:" + code, JSON.stringify(ids), "EX", 5);
  else local.set(code, ids);
}

async function saveResult(room: any) {
  if (!mongo) return;
  const id = room.code + ":" + room.round;
  const key = "serverroom:once:result:" + id;
  if (redis) {
    if ((await redis.set(key, "1", "EX", 7200, "NX")) !== "OK") return;
  } else {
    if (done.has(id)) return;
    done.add(id);
  }

  try {
    await mongo.db("serverroom").collection("results").updateOne(
      { _id: id },
      { $setOnInsert: { code: room.code, round: room.round, players: room.players, lives: room.lives, at: new Date() } },
      { upsert: true });
    console.log("Mongo saved:", id);
  } catch (e) {
    if (redis) await redis.del(key);
    else done.delete(id);
    throw e;
  }
}

const local = new Map<string, string[]>();
async function getPresence(code: string) {
  if (!redis) return new Set<string>(local.get(code) || []);
  const json = await redis.get("serverroom:presence:" + code);
  return new Set<string>(json ? JSON.parse(json) : []);
}

module.exports = { setPresence, getPresence, saveResult };
