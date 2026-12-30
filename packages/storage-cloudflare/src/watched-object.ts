import type { Changes, ChangeTopic } from "@diorama-server/core/changes/change-feed";
import { DurableObject } from "cloudflare:workers";

import { notice, ping, pong } from "./wire.ts";

export abstract class WatchedObject<Env = unknown> extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(ping, pong));
  }

  protected openChanges() {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  protected broadcast<Topic extends ChangeTopic>(message: {
    topic: Topic;
    change: Changes[Topic];
  }) {
    const text = notice.encode(message);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(text);
      } catch {
        // Closing. The feed reads again when it reconnects.
      }
    }
  }

  protected broadcastLookAgain(topics: readonly ChangeTopic[]) {
    for (const topic of new Set(topics)) {
      if (topic !== "data") this.broadcast({ topic, change: {} });
    }
  }

  /** Without this handler, the closing handshake took 10 s (Miniflare 5.20261217). */
  // oxlint-disable-next-line class-methods-use-this -- the runtime calls it on the instance
  override webSocketClose(socket: WebSocket) {
    socket.close();
  }
}
