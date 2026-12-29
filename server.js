const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");
const store = require("./store");

const SECRET = process.env.SECRET || crypto.randomBytes(32).toString("hex");
const sign = (text) =>
  crypto.createHmac("sha256", SECRET).update(text).digest("base64url");

function makeTicket(data) {
  const body = Buffer.from(JSON.stringify(data)).toString("base64url");
  return body + "." + sign(body);
}

function readTicket(ticket = "") {
  const [body, sig] = String(ticket).split(".");
  if (!body || sig !== sign(body)) return null;
  return JSON.parse(Buffer.from(body, "base64url"));
}

const ROUND_MS = 60000;
const LIVES = 3;

const BUTTONS = ["Restart Printer", "Feed the Intern", "Mute Boss", "Reboot Router",
  "Water the Server", "Hide Snacks", "Unplug Toaster", "Ping HR",
  "Clear Cache", "Calm the Client", "Refill Coffee", "Delete Meeting",
  "Charge Laptop", "Blame DNS", "Open Ticket", "Close Tabs",
  "Fan the CPU", "Call IT", "Save File", "Lock Screen",
  "Shred Memo", "Wake Intern", "Kill Process", "Push to Prod",
  "Order Pizza", "Fix WiFi", "Skip Standup", "Backup Data",
  "Stop Alarm", "Book Room"];

// team mein kisi ke paas jo button nahi hai, unme se 4 do
function giveButtons(room, id) {
  const me = room.players[id];
  const used = Object.values(room.players)
    .filter((p) => p.team === me.team)
    .flatMap((p) => p.buttons || []);
  const free = BUTTONS.filter((b) => !used.includes(b));
  me.buttons = [];
  while (me.buttons.length < 4 && free.length)
    me.buttons.push(free.splice(crypto.randomInt(free.length), 1)[0]);
}

// team ke kisi button ka instruction do
function newTask(room, id) {
  const me = room.players[id];
  const team = Object.values(room.players).filter((p) => p.team === me.team);
  const busy = team.map((p) => p.task);
  let pool = team.flatMap((p) => p.buttons || []).filter((b) => !busy.includes(b));
  const others = pool.filter((b) => !me.buttons.includes(b)); // taaki chillana pade
  if (others.length) pool = others;
  me.task = pool[crypto.randomInt(pool.length)];
}

const teamScore = (room, team) =>
  Object.values(room.players)
    .filter((p) => p.team === team)
    .reduce((sum, p) => sum + p.score, 0);

// round khatam: team ka score har member ke tournament total mein jodo
function endRound(room) {
  room.status = "finished";
  Object.values(room.players).forEach((p) => {
    if (p.team) p.total = (p.total || 0) + teamScore(room, p.team);
  });
}

// server hi decide karta hai ki tap sahi tha ya nahi
async function press(code, playerId, label) {
  const room = await store.get(code);
  const me = room.players[playerId];
  if (room.status !== "playing" || Date.now() >= room.endsAt)
    throw { status: 409, message: "Game khatam ho gaya" };
  if (room.lives[me.team] <= 0)
    throw { status: 409, message: "Team out ho gayi" };
  if (!me.buttons?.includes(label))
    throw { status: 400, message: "Yeh button tumhara nahi" };

  const owner = Object.keys(room.players).find(
    (id) => room.players[id].team === me.team && room.players[id].task === label);
  if (owner) {
    me.score++;
    newTask(room, owner);
  } else {
    me.score--;
    room.lives[me.team]--;
    if (Object.values(room.lives).every((n) => n <= 0)) endRound(room);
  }
  await store.set(code, room);
  return { correct: !!owner };
}

const app = express();
app.use(express.json());
app.use(express.static("public"));

app.post("/api/join", async (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 20);
  let code = String(req.body.code || "").trim().toUpperCase();
  if (!name) return res.status(400).json({ message: "Naam likho" });

  const playerId = crypto.randomUUID();
  let room;
  if (code) {
    room = await store.get(code);
    if (!room) return res.status(404).json({ message: "Code galat hai" });
    if (room.status !== "lobby")
      return res.status(409).json({ message: "Game shuru ho chuka hai" });
  } else {
    code = crypto.randomBytes(3).toString("hex").toUpperCase();
    room = { code, hostId: playerId, status: "lobby", players: {} };
  }
  room.players[playerId] = { name, score: 0, team: null };
  await store.set(code, room);
  res.json({ code, ticket: makeTicket({ code, playerId }) });
});

const server = http.createServer(app);
const io = new Server(server, { path: "/connect/socket" });
const game = io.of("/serverroom");

async function onlineIds(code) {
  const sockets = await game.in("table:" + code).fetchSockets();
  return new Set(sockets.map((s) => s.data.playerId));
}

// har player ko poora state
async function broadcast(code) {
  const room = await store.get(code);
  if (!room) return;
  const online = await onlineIds(code);
  const players = Object.entries(room.players).map(([id, p]) => ({
    name: p.name, team: p.team, online: online.has(id), isHost: id === room.hostId,
  }));
  const results = Object.keys(room.lives || {})
    .map(Number)
    .map((team) => ({ team, score: teamScore(room, team), lives: room.lives[team] }))
    .sort((a, b) => b.score - a.score);

  const leaders = Object.values(room.players)
    .map((p) => ({ name: p.name, total: p.total || 0 }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  for (const id of online) {
    const me = room.players[id];
    game.to("player:" + id).emit("room:state", {
      code, status: room.status, players,
      timeLeft: Math.max(0, (room.endsAt || 0) - Date.now()),
      results: room.status === "finished" ? results : [],
      leaders, round: room.round || 0,
      you: {
        isHost: id === room.hostId,
        team: me.team,
        buttons: me.buttons || [],
        task: me.task,
        teamScore: teamScore(room, me.team),
        lives: room.lives?.[me.team] ?? 0,
      },
    });
  }
}

// host 30 sec offline rahe toh koi online player host banega
function checkHostLater(code) {
  setTimeout(async () => {
    const room = await store.get(code);
    const online = await onlineIds(code);
    if (!room || online.has(room.hostId) || !online.size) return;
    room.hostId = [...online][0];
    await store.set(code, room);
    await broadcast(code);
  }, 30000);
}

async function finishGame(code, round) {
  const room = await store.get(code);
  if (!room || room.status !== "playing" || room.round !== round) return;
  endRound(room);
  await store.set(code, room);
  await broadcast(code);
}

async function startGame(code, playerId) {
  const room = await store.get(code);
  if (room.hostId !== playerId) throw { status: 403, message: "Sirf host start kar sakta hai" };
  if (room.status === "playing") throw { status: 409, message: "Game pehle se chal raha hai" };

  const ids = [...(await onlineIds(code))];
  if (ids.length < 2) throw { status: 400, message: "Kam se kam 2 players chahiye" };

  // shuffle, phir teams mein baanto
  for (let i = ids.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  // pichle round ka data saaf karo
  Object.values(room.players).forEach((p) =>
    Object.assign(p, { score: 0, team: null, buttons: [], task: null }));
  room.round = (room.round || 0) + 1;
  const teams = Math.ceil(ids.length / 5);
  ids.forEach((id, i) => (room.players[id].team = (i % teams) + 1));
  ids.forEach((id) => giveButtons(room, id));
  ids.forEach((id) => newTask(room, id));
  room.lives = {};
  for (let t = 1; t <= teams; t++) room.lives[t] = LIVES;
  room.endsAt = Date.now() + ROUND_MS;
  room.status = "playing";
  await store.set(code, room);
  const round = room.round;
  setTimeout(() => finishGame(code, round), ROUND_MS);
}

game.use(async (socket, next) => {
  const data = readTicket(socket.handshake.auth.ticket);
  const room = data && await store.get(data.code);
  if (!room || !room.players[data.playerId]) return next(new Error("bad ticket"));
  socket.data = data;
  next();
});

game.on("connection", async (socket) => {
  const { code, playerId } = socket.data;
  socket.join("player:" + playerId);
  socket.join("table:" + code);

  // har request: rate limit + ack
  let count = 0, windowStart = Date.now();
  const on = (event, handler) =>
    socket.on(event, async (payload, ack) => {
      if (typeof ack !== "function") return;
      if (Date.now() - windowStart > 1000) { windowStart = Date.now(); count = 0; }
      if (++count > 10) return ack({ ok: false, status: 429, message: "Thoda dheere" });
      try {
        const data = await handler(payload);
        ack({ ok: true, data });
        await broadcast(code);
      } catch (e) {
        ack({ ok: false, status: e.status || 500, message: e.message });
      }
    });

  on("host:start", () => startGame(code, playerId));
  on("state:get", () => null);
  on("button:press", (label) => press(code, playerId, label));

  socket.on("disconnect", async () => {
    await broadcast(code);
    checkHostLater(code);
  });

  // lobby mein offline tha aur game shuru ho gaya, toh sabse chhoti team
  const room = await store.get(code);
  const me = room.players[playerId];
  if (room.status === "playing" && !me.team) {
    const size = {};
    Object.values(room.players).forEach((p) => p.team && (size[p.team] = (size[p.team] || 0) + 1));
    me.team = Number(Object.keys(size).sort((a, b) => size[a] - size[b])[0]);
    giveButtons(room, playerId);
    newTask(room, playerId);
    await store.set(code, room);
  }
  await broadcast(code);
  checkHostLater(code);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("server started on " + PORT));