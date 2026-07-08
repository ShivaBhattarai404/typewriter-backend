import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync.js";
import * as encoding from "lib0/encoding.js";
import * as decoding from "lib0/decoding.js";
import WebSocket from "ws";
import {
  applyAwarenessUpdate,
  Awareness,
  encodeAwarenessUpdate,
} from "y-protocols/awareness.js";

// message types for document content update
const MSG_SYNC = 0;

// message types for awareness update (cursor position, selection, etc.)
const MSG_AWARENESS = 1;

// message types for app-level events (document deleted, renamed, role changed, etc.)
const MSG_APP_EVENT = 2;

function writeSyncStep1(ydoc) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_SYNC);
  syncProtocol.writeSyncStep1(encoder, ydoc);
  return encoding.toUint8Array(encoder);
}

// helper function to mark the unit8array payload as a document update so that frontend can distinguish between doc update and awareness update
function markThePayloadAsDocUpdate(update) {
  // first create an encoder
  const encoder = encoding.createEncoder();

  // currently encoder is empty
  // write a MSG_SYNC flag (0)
  // it tells the browser that this is a Yjs update message (0 for update, 1 for awareness)
  encoding.writeVarUint(encoder, MSG_SYNC);

  // now we put the document update into the encoder
  // we don't know how to put it but syncProtocol knows how to do it
  // so we let it do the writing
  syncProtocol.writeUpdate(encoder, update);

  // after everything is written, we convert the encoder to a Uint8Array and return it
  return encoding.toUint8Array(encoder);
}

function writeAwarenessUpdate(awareness, clientIds) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_AWARENESS);
  encoding.writeVarUint8Array(
    encoder,
    encodeAwarenessUpdate(awareness, clientIds),
  );
  return encoding.toUint8Array(encoder);
}

// create packet for app event (document deleted, renamed, role changed, etc.)
function writeAppEvent(eventPayload) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_APP_EVENT);
  encoding.writeVarString(encoder, JSON.stringify(eventPayload));
  return encoding.toUint8Array(encoder);
}

function mergeBuffer(message) {
  if (message instanceof Uint8Array) return message;
  if (ArrayBuffer.isView(message)) {
    return new Uint8Array(
      message.buffer,
      message.byteOffset,
      message.byteLength,
    );
  }
  return new Uint8Array(message);
}

function canEdit(role) {
  return role === "owner" || role === "editor";
}

export class Room {
  constructor(
    name,
    {
      docId,
      persistence,
      broker = null,
      idleMs = 300000,
      maxPayloadBytes = 1048576,
    } = {},
    onDestroyCallback = null,
  ) {
    this.name = name;
    this.docId = docId;
    this.persistence = persistence;
    this.broker = broker;
    this.idleMs = idleMs;
    this.maxPayloadBytes = maxPayloadBytes;
    this.ydoc = new Y.Doc();
    this.awareness = new Awareness(this.ydoc);
    this.sockets = new Set();
    this.destroyed = false;
    this.idleTimer = null;
    this.remoteUnsubscribe = null;
    this.onDestroyCallback = onDestroyCallback;
    // set an event listener that fires whenever the ydoc is updated
    this.ydoc.on("update", (update, origin) => {
      if (this.destroyed) return;
      // if update is coming from persistence or redis, we don't need to save it again or broadcast it
      // very critical point: if we don't check for origin, then we will have an infinite loop of updates being sent back and forth between servers
      if (origin === "persistence" || origin === "redis") return;

      if (this.persistence) {
        this.persistence.scheduleSave(
          this.docId,
          this.ydoc,
          origin?.user?.id || null,
        );
      }

      if (this.broker) {
        void this.broker.publish(this.name, update, {
          docId: this.docId,
          source: origin?.user?.id || null,
        });
      }

      // we add flags and update it so that frontend can distinguish either it doc update or awareness update
      // if we send "update" directly to frontend, then frontend will not know whether it is doc update or awareness update
      const payload = markThePayloadAsDocUpdate(update);

      for (const socket of this.sockets) {
        if (socket === origin) continue;
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(payload);
        }
      }
    });

    this.awareness.on("update", ({ added, updated, removed }, origin) => {
      if (this.destroyed) return;
      const changed = [...added, ...updated, ...removed];
      if (changed.length === 0) return;

      const payload = writeAwarenessUpdate(this.awareness, changed);
      for (const socket of this.sockets) {
        if (socket === origin) continue;
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(payload);
        }
      }
    });
  }

  async initialize() {
    if (this.persistence) {
      await this.persistence.load(this.docId, this.ydoc);
    }

    if (this.broker) {
      this.remoteUnsubscribe = await this.broker.subscribe(
        this.name,
        // handler method, which decides what to do when a message is received
        // the message is a Yjs update, coming from another socket server (another user editing the same document)
        (payload) => {
          if (!payload) return;
          if (payload.roomName !== this.name) return;

          if (payload.type === "y-update") {
            try {
              const update = new Uint8Array(
                Buffer.from(payload.update, "base64"),
              );
              Y.applyUpdate(this.ydoc, update, "redis");
            } catch (error) {
              console.error(
                `failed to apply redis update for ${this.name}:`,
                error,
              );
            }
            return;
          }

          // "y-snapshot-restore" | "document-deleted" | "document-renamed" | "role-changed" —
          // pure notifications from the REST layer. Never touches ydoc;
          // just relayed as-is to every socket currently in this room.
          this.broadcastAppEvent(payload);
        },
      );
    }
  }

  async addSocket(socket) {
    this.sockets.add(socket);
    await this.initialize();

    socket.binaryType = "arraybuffer";
    socket.send(writeSyncStep1(this.ydoc));

    const currentClients = Array.from(this.awareness.getStates().keys());
    if (currentClients.length > 0) {
      socket.send(writeAwarenessUpdate(this.awareness, currentClients));
    }

    socket.on("message", (msg) => this.handleMessage(socket, msg));
    socket.on("close", () => this.removeSocket(socket));
    socket.on("error", () => this.removeSocket(socket));
  }

  handleMessage(socket, msg) {
    if (this.destroyed) return;

    const buffer = mergeBuffer(msg);
    if (buffer.byteLength > this.maxPayloadBytes) {
      socket.close(1009, "Payload too large");
      return;
    }

    const decoder = decoding.createDecoder(buffer);
    const encoder = encoding.createEncoder();
    const messageType = decoding.readVarUint(decoder);

    // if the message is a document update
    if (messageType === MSG_SYNC) {
      // MSG_SYNC wraps THREE distinct sub-messages: syncStep1 (a pure read
      // request — "what's your state?"), syncStep2 (client pushing what it
      // had that the server didn't), and update (a live edit). Only the
      // latter two ever mutate the doc. Blocking on the outer MSG_SYNC type
      // alone — as before — meant a viewer's very first handshake message
      // got treated as an edit attempt and closed the whole socket.
      //
      // Peek the sub-type on a throwaway decoder at the same position,
      // WITHOUT consuming the real `decoder` — readSyncMessage below still
      // needs to read from the start of the sub-message itself.
      const peekDecoder = decoding.createDecoder(buffer);
      peekDecoder.pos = decoder.pos;
      const syncSubType = decoding.readVarUint(peekDecoder);

      const isMutatingSubMessage =
        syncSubType === syncProtocol.messageYjsSyncStep2 ||
        syncSubType === syncProtocol.messageYjsUpdate;

      if (isMutatingSubMessage && !canEdit(socket.role)) {
        // Silently drop this ONE message. Connection stays open — the
        // viewer keeps receiving broadcasts, they just can't push content.
        return;
      }

      encoding.writeVarUint(encoder, MSG_SYNC);

      // this is the heart of the operation
      // it reads the update from the decoder, applies it to the ydoc, and writes the response to the encoder
      // when it updates the doc, it will trigger the ydoc.on("update") event
      // which will broadcast the update to all other sockets and also save it to persistence and broker
      syncProtocol.readSyncMessage(decoder, encoder, this.ydoc, socket);
      const replyToFrontend = encoding.toUint8Array(encoder);
      if (replyToFrontend.length > 1 && socket.readyState === WebSocket.OPEN) {
        socket.send(replyToFrontend);
      }
      return;
    }

    // if the message is an awareness update
    if (messageType === MSG_AWARENESS) {
      const update = decoding.readVarUint8Array(decoder);
      applyAwarenessUpdate(this.awareness, update, socket);
      return;
    }

    // MSG_APP_EVENT is server -> client only (delete/rename/role-change
    // notifications originating from REST). A client should never send one;
    // if it does, drop it silently rather than treating it as valid input.
    if (messageType === MSG_APP_EVENT) return;

    // if the message type is neither doc update, awareness, nor a known
    // server-originated event, then close the socket with an error
    socket.close(1003, "Unsupported message type");
  }

  // broadcast an app-level event to all sockets in this room
  // (document deleted, renamed, role changed, etc.)
  async broadcastAppEvent(eventPayload) {
    if (this.destroyed) return;
    const { roomName, ...eventPayloadWithoutRoomName } = eventPayload;

    if (eventPayloadWithoutRoomName.type === "y-snapshot-restore") {
      const snapshotId = eventPayloadWithoutRoomName.snapshotId;
      try {
        await this.persistence.restoreSnapshot(
          this.ydoc,
          this.docId,
          snapshotId,
        );
      } catch (error) {
        console.log("error restoring snapshot", error);
      }
    }
    // if role has been changed, update the role of that user's socket in this room (if they are connected)
    if (eventPayloadWithoutRoomName.type === "y-role-changed") {
      for (const socket of this.sockets) {
        if (socket.user?.id === eventPayloadWithoutRoomName.userId) {
          socket.role = eventPayloadWithoutRoomName.role;
        }
      }
    }

    // send the event to all sockets, to react to it own their side
    const payload = writeAppEvent(eventPayloadWithoutRoomName);
    for (const socket of this.sockets) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(payload);
      }
    }

    // now once the event has been sent to all sockets, we can take action on the server side
    // close all sockets in this room
    if (eventPayloadWithoutRoomName.type === "y-document-deleted") {
      this.closeAllSockets("Document deleted");
    }

    // close only the socket of the user whose access has been revoked
    if (eventPayloadWithoutRoomName.type === "y-access-revoked") {
      for (const socket of this.sockets) {
        if (socket.user?.id === eventPayloadWithoutRoomName.userId) {
          socket.close(1008, "Access revoked");
        }
      }
    }
  }

  removeSocket(socket) {
    this.sockets.delete(socket);
    if (this.sockets.size === 0) {
      this.scheduleDestroy();
    }
  }

  closeAllSockets(message = "Room closed") {
    for (const socket of this.sockets) {
      socket.close(1008, message);
    }
  }

  scheduleDestroy() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      void this.destroy();
    }, this.idleMs);
  }

  async destroy() {
    if (this.destroyed) return;
    this.destroyed = true;

    if (this.idleTimer) clearTimeout(this.idleTimer);

    if (this.remoteUnsubscribe) {
      await this.remoteUnsubscribe();
      this.remoteUnsubscribe = null;
    }

    if (this.persistence) {
      this.persistence.clear(this.docId);
      await this.persistence.flush(this.docId, this.ydoc);
    }

    this.awareness.destroy();
    this.ydoc.destroy();
    if (this.onDestroyCallback) {
      this.onDestroyCallback();
    }
  }
}

export class RoomManager {
  constructor({ persistence, broker, idleMs, maxPayloadBytes } = {}) {
    this.persistence = persistence;
    this.broker = broker;
    this.idleMs = idleMs;
    this.maxPayloadBytes = maxPayloadBytes;
    this.rooms = new Map();
  }

  getRoom({ roomName, docId }) {
    const existing = this.rooms.get(roomName);
    if (existing && !existing.destroyed) return existing;

    const room = new Room(
      roomName,
      {
        docId,
        persistence: this.persistence,
        broker: this.broker,
        idleMs: this.idleMs,
        maxPayloadBytes: this.maxPayloadBytes,
      },
      () => {
        this.rooms.delete(roomName);
      },
    );
    this.rooms.set(roomName, room);
    return room;
  }

  async closeAll() {
    // copy all rooms in an array
    const rooms = [...this.rooms.values()];

    // clear the instance variable
    this.rooms.clear();

    // run a loop to destroy all rooms in parallel
    await Promise.all(rooms.map((room) => room.destroy()));
  }
}
