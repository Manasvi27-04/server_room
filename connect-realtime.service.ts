import { Server } from "socket.io";
import type { Server as HttpServer } from "http";

export function createRealtime(server: HttpServer) {
  return new Server(server, {
    path: "/connect/socket",
    transports: ["websocket", "polling"],
  });
}