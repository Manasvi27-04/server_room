const { redis } = require("./redis");

const TTL = 2 * 60 * 60;
const rooms = new Map<string, string>();
const key = (code: string) => "serverroom:room:demo:" + code; // demo = org

// value tabhi badlo jab beech mein kisi aur ne na badli ho
const CAS = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  redis.call("set", KEYS[1], ARGV[2], "EX", ARGV[3])
  return 1
end
return 0`;

const read = async (code: string) => (redis ? redis.get(key(code)) : rooms.get(code));

async function swap(code: string, old: string, next: string) {
  if (redis) return (await redis.eval(CAS, 1, key(code), old, next, TTL)) === 1;
  if (rooms.get(code) !== old) return false;
  rooms.set(code, next);
  return true;
}

module.exports = {
  async get(code: string) {
    const json = await read(code);
    return json ? JSON.parse(json) : undefined;
  },
  // sirf naya room banane ke liye
  async set(code: string, room: unknown) {
    const json = JSON.stringify(room);
    if (redis) await redis.set(key(code), json, "EX", TTL);
    else rooms.set(code, json);
  },
  // baaki har change yahan se
  async update(code: string, change: (room: any) => unknown) {
    for (let i = 0; i < 20; i++) {
      const old = await read(code);
      if (!old) return undefined;
      const room = JSON.parse(old);
      if (change(room) === false) return room;
      if (await swap(code, old, JSON.stringify(room))) return room;
    }
    throw { status: 409, message: "Please try again" };
  },
};