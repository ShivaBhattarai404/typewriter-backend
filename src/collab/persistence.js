import * as Y from "yjs";
import { loadSnapshot, saveSnapshot } from "../services/documents.js";

export class PostgresSnapshotPersistence {
  constructor({ saveDebounceMs = 1000 } = {}) {
    this.saveDebounceMs = saveDebounceMs;
    this.pending = new Map();
  }

  async load(docId, ydoc) {
    // when load is called
    // snapshot stored in postgres is loaded and is merged with existing ydoc
    // if snapshot is empty, then ydoc remains unchanged
    // if snapshot is not empty, then ydoc is updated with the snapshot
    // this allows for multiple servers to load the same document and merge their changes
    // without overwriting each other's changes
    const snapshot = await loadSnapshot(docId);
    if (snapshot && snapshot.length > 0) {
      Y.applyUpdate(ydoc, new Uint8Array(snapshot), "persistence");
    }
  }

  scheduleSave(docId, ydoc, createdBy = null) {
    const prev = this.pending.get(docId);
    // remove the previous timer if it exists
    if (prev) clearTimeout(prev);

    const timer = setTimeout(async () => {
      // since we are saving the snapshot, we can remove it from the pending map
      this.pending.delete(docId);
      try {
        await this.flush(docId, ydoc, createdBy);
      } catch (error) {
        console.error(`[collab] failed to save snapshot for ${docId}:`, error);
      }
    }, this.saveDebounceMs);

    this.pending.set(docId, timer);
  }

  async flush(docId, ydoc, createdBy = null) {
    const update = Y.encodeStateAsUpdate(ydoc);
    await saveSnapshot(docId, Buffer.from(update), createdBy);
  }

  clear(docId) {
    const timer = this.pending.get(docId);
    if (timer) clearTimeout(timer);
    this.pending.delete(docId);
  }
}
