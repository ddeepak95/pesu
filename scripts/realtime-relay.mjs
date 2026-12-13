import http from "node:http";
import { randomBytes } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";

const port = Number(process.env.REALTIME_RELAY_PORT ?? 3011);
const secret = process.env.REALTIME_RELAY_SECRET;
const production = process.env.NODE_ENV === "production";
if (production && !secret)
  throw new Error("Set REALTIME_RELAY_SECRET on the relay and app.");
const tickets = new Map();
const activeAttempts = new Set();
const server = http.createServer((_req, res) => res.writeHead(404).end());
const sockets = new WebSocketServer({
  noServer: true,
  maxPayload: 65536,
  perMessageDeflate: false,
});

server.on("upgrade", (request, stream, head) => {
  const host = request.url === "/host";
  const token = request.headers["sec-websocket-protocol"];
  const room = typeof token === "string" ? tickets.get(token) : undefined;
  const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
    stream.remoteAddress,
  );
  const authorizedHost =
    !request.headers.origin &&
    (secret
      ? request.headers.authorization === "Bearer " + secret
      : !production && local);
  const attempt = request.headers["x-attempt-id"];
  if (host && (!attempt || activeAttempts.has(attempt))) {
    stream.end("HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n");
    return;
  }
  if (host ? !authorizedHost : request.url !== "/audio" || !room) {
    stream.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return;
  }
  if (room) tickets.delete(token);
  sockets.handleUpgrade(request, stream, head, (socket) => {
    socket.on("error", () => socket.terminate());
    if (!host) {
      clearTimeout(room.timer);
      room.client = socket;
      room.host.send(JSON.stringify({ type: "attached" }));
      socket.on("message", (frame, binary) => {
        if (
          room.host.readyState !== WebSocket.OPEN ||
          room.host.bufferedAmount > 262144
        )
          return socket.close(1013);
        if (!binary) {
          try {
            const control = JSON.parse(frame.toString());
            if (!["text", "mute", "end", "answer"].includes(control.type))
              return socket.close(1008);
          } catch {
            return socket.close(1007);
          }
        }
        room.host.send(frame, { binary });
      });
      socket.on("close", () => {
        if (room.host.readyState === WebSocket.OPEN) room.issueTicket();
      });
      return;
    }
    const connection = {
      host: socket,
      client: null,
      timer: undefined,
      token: null,
      issueTicket() {
        this.token = randomBytes(32).toString("hex");
        tickets.set(this.token, this);
        socket.send(JSON.stringify({ type: "ticket", ticket: this.token }));
        this.timer = setTimeout(
          () => socket.close(1000, "Ticket expired"),
          30000,
        );
      },
    };
    activeAttempts.add(attempt);
    connection.issueTicket();
    socket.on("close", () => {
      clearTimeout(connection.timer);
      tickets.delete(connection.token);
      activeAttempts.delete(attempt);
      connection.client?.close();
    });
  });
});
server.listen(
  port,
  process.env.REALTIME_RELAY_HOST ?? (production ? "0.0.0.0" : "127.0.0.1"),
  () => {
    console.log(
      "Realtime audio relay listening on port",
      server.address().port,
    );
  },
);
