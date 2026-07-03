import Redis from "ioredis";
import crypto from "crypto";

export class RedisBroker {
  constructor({ url = "" } = {}) {
    this.configured = Boolean(url);
    this.serverId = crypto.randomUUID();

    // this stores list of handlers for each channel
    // handlers are simply callback functions
    // when a message is received on a channel, all its handlers are called with the message payload
    this.handlersCollection = new Map();
    this.subscriptions = new Set();

    if (!this.configured) {
      this.publisher = null;
      this.subscriber = null;
      return;
    }

    this.publisher = new Redis(url);
    this.subscriber = new Redis(url);

    // broadcast messages when any subscriber publishes to the channel
    this.subscriber.on("message", (channelName, message) => {
      const handlersOfChannel = this.handlersCollection.get(channelName);
      if (!handlersOfChannel || handlersOfChannel.size === 0) return;

      let payload;
      try {
        payload = JSON.parse(message);
      } catch {
        return;
      }

      // if the message was published by itself then ignore it
      if (payload.serverId === this.serverId) return;

      // broadcast the message to all the handlers of this channel
      for (const handler of handlersOfChannel) {
        handler(payload);
      }
    });
  }

  channel(roomName) {
    return `typewriter:room:${roomName}`;
  }

  async subscribe(roomName, handler) {
    if (!this.configured) {
      return async () => {};
    }

    const channelName = this.channel(roomName);

    // get all the existing handlers of this channel
    // if there are no handlers yet, create a new one
    const existingHandlers = this.handlersCollection.get(channelName);

    if (existingHandlers) {
      // since .get() returns a reference to the original Set, we can simply add the new handler to it
      existingHandlers.add(handler);
    } else {
      this.handlersCollection.set(channelName, new Set([handler]));
    }

    const subscriptionsExists = this.subscriptions.has(channelName);
    if (!subscriptionsExists) {
      await this.subscriber.subscribe(channelName);
      this.subscriptions.add(channelName);
    }

    // return a function to unsubscribe the handler
    return async () => {
      const existingHandlers = this.handlersCollection.get(channelName);
      if (!existingHandlers) return;

      // remove the handler
      existingHandlers.delete(handler);

      // if all handlers are removed
      if (existingHandlers.size === 0) {
        // delete this channel from the collection
        this.handlersCollection.delete(channelName);

        // if this channel is in the subscriptions list, unsubscribe it and remove it from the list
        if (this.subscriptions.has(channelName)) {
          await this.subscriber.unsubscribe(channelName);
          this.subscriptions.delete(channelName);
        }
      }
    };
  }

  async publish(roomName, update, meta = {}) {
    if (!this.configured) return;

    const channelName = this.channel(roomName);
    const message = JSON.stringify({
      type: "y-update",
      serverId: this.serverId,
      roomName,
      update: Buffer.from(update).toString("base64"),
      meta,
      createdAt: Date.now(),
    });

    await this.publisher.publish(channelName, message);
  }

  async close() {
    if (!this.configured) return;

    await this.publisher.quit();
    await this.subscriber.quit();
  }
}
