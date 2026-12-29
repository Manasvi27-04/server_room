const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
app.use(express.static("public")); // public folder ki files serve

const server = http.createServer(app); // Express aur Socket.IO ka common server
const io = new Server(server, { path: "/connect/socket" });
const game = io.of("/serverroom"); // is game ka namespace

game.on("connection", (socket) => {
  console.log("connected:", socket.id);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("server started on " + PORT));