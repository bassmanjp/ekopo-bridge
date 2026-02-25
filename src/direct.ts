/**
 * Direct Mode — LAN WebSocket server (backward-compatible with relay/server.ts).
 *
 * Runs a Bun.serve() WebSocket server on a local port.
 * Functionally identical to the original relay but uses the shared runner.
 *
 * v1.4: Sends bridge_id to phone after handshake (capabilities/chat received).
 */

import { processMessage, cleanupClient } from "./runner";

const DEFAULT_PORT = 9876;
const DEFAULT_BIND = "0.0.0.0";

export function startDirect(opts: { port?: number; bind?: string; token?: string; bridgeId?: string }) {
  const port = opts.port ?? parseInt(process.env.PORT ?? String(DEFAULT_PORT));
  const bind = opts.bind ?? process.env.RELAY_BIND ?? DEFAULT_BIND;
  const token = opts.token ?? process.env.RELAY_TOKEN ?? "";
  const bridgeId = opts.bridgeId;

  Bun.serve({
    hostname: bind,
    port,

    fetch(req, server) {
      if (token) {
        const url = new URL(req.url);
        if (url.searchParams.get("token") !== token) {
          return new Response("Unauthorized", { status: 401 });
        }
      }
      if (server.upgrade(req, { data: { sentBridgeId: false } })) return;
      return new Response("Ekopo Bridge v1.4 (direct)", { status: 200 });
    },

    websocket: {
      async message(ws, message) {
        let data: any;
        try {
          data = JSON.parse(message as string);
        } catch {
          ws.send(JSON.stringify({ type: "error", message: "Invalid JSON" }));
          return;
        }

        // Handshake-gated bridge_id delivery: send only after receiving
        // capabilities or chat (not on onopen — probes must be side-effect-free)
        if (bridgeId && !ws.data.sentBridgeId && (data.type === "capabilities" || data.type === "chat")) {
          ws.data.sentBridgeId = true;
          ws.send(JSON.stringify({ type: "bridge_id", id: bridgeId }));
        }

        processMessage(ws, data, ws);
      },

      close(ws) {
        cleanupClient(ws);
      },
    },
  });

  console.log(`Ekopo Bridge v1.4 (direct) listening on ws://${bind}:${port}`);
}
