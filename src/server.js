import express from "express";
import http from "http";
import cookieParser from "cookie-parser";
import { WebSocketServer } from "ws";
import { config } from "./config.js";
import { authenticateHttpRequest } from "./auth/currentUser.js";
import { authRouter } from "./routes/auth.js";
import { getDocumentsRouter } from "./routes/documents.js";
import { healthRouter } from "./routes/health.js";
import { notFound, errorHandler } from "./middleware/error.js";
import { authorizeWebSocketConnection } from "./collab/auth.js";

import { PostgresSnapshotPersistence } from "./collab/persistence.js";
import { RoomManager } from "./collab/rooms.js";
import { RedisBroker } from "./collab/broker.js";

const app = express();
const persistence = new PostgresSnapshotPersistence({
  saveDebounceMs: config.snapshotSaveDebounceMs,
});

const broker = new RedisBroker({
  url: config.redisUrl,
});

const rooms = new RoomManager({
  persistence,
  broker,
  idleMs: config.docIdleMs,
  maxPayloadBytes: config.wsMaxPayloadBytes,
});

// allow cors
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, DELETE, OPTIONS",
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Requested-With",
  );
  res.setHeader("Access-Control-Allow-Credentials", "true");
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use(authenticateHttpRequest);
app.use(healthRouter);
app.use("/auth", authRouter);
app.use("/documents", getDocumentsRouter(rooms));
app.use(notFound);
app.use(errorHandler);

const server = http.createServer(app);

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: config.wsMaxPayloadBytes,
});

server.on("upgrade", async (request, socket, head) => {
  try {
    const auth = await authorizeWebSocketConnection(request);

    if (!auth.ok) {
      const phrase = auth.statusCode === 403 ? "Forbidden" : "Unauthorized";
      const body = auth.body || phrase;
      socket.write(
        `HTTP/1.1 ${auth.statusCode} ${phrase}\r\n` +
          "Connection: close\r\n" +
          "Content-Type: text/plain\r\n" +
          `Content-Length: ${Buffer.byteLength(body)}\r\n` +
          "\r\n" +
          body,
      );
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.user = auth.user;
      ws.docId = auth.docId;
      ws.role = auth.role;
      wss.emit("connection", ws, request);
    });
  } catch {
    socket.destroy();
  }
});

wss.on("connection", async (ws) => {
  const roomName = `doc:${ws.docId}`;
  const room = rooms.getRoom({ roomName, docId: ws.docId });
  await room.addSocket(ws);
});

server.listen(config.port, config.host, () => {
  console.log(
    `HTTP + WebSocket server running at http://${config.host}:${config.port}`,
  );
});

// shutdown gracefully
async function shutdown(signal) {
  console.log(`received ${signal}, shutting down`);
  server.close();
  wss.close();
  await rooms.closeAll();
  await broker.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
