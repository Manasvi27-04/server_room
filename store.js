const rooms = new Map();

module.exports = {
  async get(code) { return rooms.get(code); },
  async set(code, room) { rooms.set(code, room); },
};