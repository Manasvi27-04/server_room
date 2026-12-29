const express = require("express");
const http = require("http");
const crypto = require("crypto");
const store = require("./store");
const { lock } = require("./redis");
const { createRealtime } = require("./connect-realtime.service");
const { attachRelay } = require("./relay-realtime.service");
const { setPresence, getPresence, saveResult } = require("./relay-store");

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
  return JSON.parse(Buffer.from(body, "base64url").toString());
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

function giveButtons(room, id) {
  const me = room.players[id];
  const used = Object.values(room.players)
    .filter((p: any) => p.team === me.team)
    .flatMap((p: any) => p.buttons || []);
  const free = BUTTONS.filter((b) => !used.includes(b));
  me.buttons = [];
  while (me.buttons.length < 4 && free.length)
    me.buttons.push(free.splice(crypto.randomInt(free.length), 1)[0]);
}

function newTask(room, id) {
  const me = room.players[id];
  const team: any[] = Object.values(room.players).filter((p: any) => p.team === me.team);
  const busy = team.map((p) => p.task);
  let pool = team.flatMap((p) => p.buttons || []).filter((b) => !busy.includes(b));
  const others = pool.filter((b) => !me.buttons.includes(b));
  if (others.length) pool = others;
  me.task = pool[crypto.randomInt(pool.length)];
}

const teamScore = (room, team) =>
  Object.values(room.players)
    .filter((p: any) => p.team === team)
    .reduce((sum: number, p: any) => sum + p.score, 0);

function endRound(room) {
  room.status = "finished";
  Object.values(room.players).forEach((p: any) => {
    if (p.team) p.total = (p.total || 0) + teamScore(room, p.team);
  });
}

async function press(code, playerId, label) {
  let correct = false;
  await store.update(code, (room) => {
    const me = room.players[playerId];
    if (room.status !== "playing" || Date.now() >= room.endsAt)
      throw { status: 409, message: "Game is over" };
    if (room.lives[me.team] <= 0)
      throw { status: 409, message: "Your team is out" };
    if (!me.buttons?.includes(label))
      throw { status: 400, message: "This is not your button" };

    const owner = Object.keys(room.players).find(
      (id) => room.players[id].team === me.team && room.players[id].task === label);
    correct = !!owner;
    if (owner) {
      me.score++;
      newTask(room, owner);
    } else {
      me.score--;
      room.lives[me.team]--;
      if (Object.values(room.lives).every((n: any) => n <= 0)) endRound(room);
    }
  });
  return { correct };
}

const app = express();
app.use(express.json());
app.use(express.static("public"));

app.post("/api/join", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim().slice(0, 20);
    let code = String(req.body.code || "").trim().toUpperCase();
    if (!name) return res.status(400).json({ message: "Enter your name" });

    const playerId = crypto.randomUUID();
    const player = { name, score: 0, team: null };
    if (code) {
      const room = await store.update(code, (r) => {
        if (r.status === "playing") throw { status: 409, message: "Game has already started" };
        r.players[playerId] = player;
      });
      if (!room) return res.status(404).json({ message: "Wrong code" });
    } else {
      code = crypto.randomBytes(3).toString("hex").toUpperCase();
      await store.set(code, {
        code, hostId: playerId, status: "lobby", players: { [playerId]: player },
      });
    }
    const age = 2 * 60 * 60 * 1000;
    res.cookie("sid", makeTicket({ code, playerId, exp: Date.now() + age }), {
      httpOnly: true,
      sameSite: "lax",
      secure: req.headers["x-forwarded-proto"] === "https",
      maxAge: age,
    });
    res.json({ code, ticket: makeTicket({ code, playerId }) });
  } catch (e: any) {
    res.status(e.status || 500).json({ message: e.message });
  }
});

const server = http.createServer(app);
const io = createRealtime(server);
attachRelay(io);
const game = io.of("/serverroom");
const active = new Set<string>();

async function onlineIds(code) {
  const sockets = await game.in("table:" + code).fetchSockets();
  return new Set<string>(sockets.map((s) => s.data.playerId));
}

async function broadcast(code) {
  const room = await store.get(code);
  if (!room) return;
  if (room.status === "finished") saveResult(room).catch(console.error);
  await setPresence(code, [...(await onlineIds(code))]);
  const online = await getPresence(code);
  const players = Object.entries(room.players).map(([id, p]: [string, any]) => ({
    name: p.name, team: p.team, online: online.has(id), isHost: id === room.hostId,
  }));
  const results = Object.keys(room.lives || {})
    .map(Number)
    .map((team) => ({ team, score: teamScore(room, team), lives: room.lives[team] }))
    .sort((a, b) => b.score - a.score);
  const leaders = Object.values(room.players)
    .map((p: any) => ({ name: p.name, total: p.total || 0 }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  for (const id of online) {
    const me = room.players[id];
    if (!me) continue;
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

async function startGame(code, playerId) {
  const ids = [...(await onlineIds(code))];
  await store.update(code, (room) => {
    if (room.hostId !== playerId) throw { status: 403, message: "Only the host can start" };
    if (room.status === "playing") throw { status: 409, message: "Game is already running" };
    if (ids.length < 2) throw { status: 400, message: "At least 2 players needed" };

    for (let i = ids.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    Object.values(room.players).forEach((p: any) =>
      Object.assign(p, { score: 0, team: null, buttons: [], task: null }));
    room.round = (room.round || 0) + 1;
    const teams = ids.length < 4 ? 1 : Math.max(2, Math.ceil(ids.length / 5));
    ids.forEach((id, i) => (room.players[id].team = (i % teams) + 1));
    ids.forEach((id) => giveButtons(room, id));
    ids.forEach((id) => newTask(room, id));
    room.lives = {};
    for (let t = 1; t <= teams; t++) room.lives[t] = LIVES;
    room.endsAt = Date.now() + ROUND_MS;
    room.status = "playing";
  });
}

function readSession(cookie = "") {
  const match = cookie.match(/(?:^|;\s*)sid=([^;]+)/);
  const session = readTicket(match?.[1]);
  return session && session.exp > Date.now() ? session : null;
}

game.use(async (socket, next) => {
  const data = readTicket(socket.handshake.auth.ticket)
    || readSession(socket.handshake.headers.cookie);
  const room = data && await store.get(data.code);
  if (!room || !room.players[data.playerId]) return next(new Error("bad ticket"));
  socket.data = data;
  next();
});

game.on("connection", async (socket) => {
  const { code, playerId } = socket.data;
  socket.join("player:" + playerId);
  socket.join("table:" + code);
  console.log("connected on replica", process.env.RAILWAY_REPLICA_ID, code);
  active.add(code);

  let count = 0, windowStart = Date.now();
  const on = (event, handler) =>
    socket.on(event, async (payload, ack) => {
      if (typeof ack !== "function") return;
      if (Date.now() - windowStart > 1000) { windowStart = Date.now(); count = 0; }
      if (++count > 10) return ack({ ok: false, status: 429, message: "Slow down" });
      try {
        const data = await handler(payload);
        ack({ ok: true, data });
        await broadcast(code);
      } catch (e: any) {
        ack({ ok: false, status: e.status || 500, message: e.message });
      }
    });

  on("host:start", () => startGame(code, playerId));
  on("state:get", () => finishIfTimeUp(code));
  on("button:press", (label) => press(code, playerId, label));

  socket.on("disconnect", () => broadcast(code).catch(console.error));

  // late join: sabse chhoti team
  await store.update(code, (room) => {
    const me = room.players[playerId];
    if (room.status !== "playing" || me.team) return false;
    const size = {};
    Object.values(room.players).forEach((p: any) => p.team && (size[p.team] = (size[p.team] || 0) + 1));
    me.team = Number(Object.keys(size).sort((a, b) => size[a] - size[b])[0]);
    giveButtons(room, playerId);
    newTask(room, playerId);
  });
  await broadcast(code);
});

async function finishIfTimeUp(code: string) {
  let ended = false;
  await store.update(code, (r) => {
    ended = r.status === "playing" && Date.now() >= r.endsAt;
    if (!ended) return false;
    endRound(r);
  });
  return ended;
}

async function tick(code: string) {
  if (!(await lock("tick:" + code, 450))) return;
  if (await finishIfTimeUp(code)) await broadcast(code);
  await setPresence(code, [...(await onlineIds(code))]);
  const online = await getPresence(code);
  await setPresence(code, [...online]);
  let changed = false;

  const room = await store.update(code, (r) => {
    changed = false;
    // round clock
    if (r.status === "playing" && Date.now() >= r.endsAt) {
      endRound(r);
      changed = true;
    }
    // host 30 sec offline ho toh naya host
    if (!online.size || online.has(r.hostId)) {
      if (r.hostAwayAt) { delete r.hostAwayAt; changed = true; }
    } else if (!r.hostAwayAt) {
      r.hostAwayAt = Date.now();
      changed = true;
    } else if (Date.now() - r.hostAwayAt >= 30000) {
      r.hostId = [...online][0];
      delete r.hostAwayAt;
      changed = true;
    }
    return changed;
  });

  if (!room || (!online.size && room.status !== "playing")) active.delete(code);
  if (changed) await broadcast(code);
}

setInterval(() => {
  for (const code of active) tick(code).catch(console.error);
}, 500);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("server started on " + PORT));