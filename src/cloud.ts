/**
 * Cloud Mode — Outbound WSS connection to the Ekopo broker.
 *
 * v1.3: Desktop bridge connects, gets a 6-digit pair code, relays messages.
 * v1.4: If bridgeId provided, connects to named room via SHA256(bridgeId).
 *        Falls back to 6-digit code if no bridgeId.
 */

import { processMessage, cleanupClient, type WsSink } from "./runner";

const DEFAULT_BROKER = "wss://ekopo-broker.jeanpascalcomeau.workers.dev";
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

async function sha256hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function startCloud(opts: { broker?: string; bridgeId?: string }) {
  const brokerUrl = opts.broker ?? DEFAULT_BROKER;
  const bridgeId = opts.bridgeId;
  let reconnectDelay = RECONNECT_BASE_MS;
  let clientKey = Symbol("cloud-client");

  // Compute named room hash once
  const roomHash = bridgeId ? await sha256hex(bridgeId) : null;

  function connect() {
    const url = roomHash
      ? `${brokerUrl}/pair?id=${roomHash}`
      : `${brokerUrl}/pair`;
    console.log(`Connecting to broker: ${url.replace(/id=[a-f0-9]+/, "id=<hash>")}`);

    const ws = new WebSocket(url);
    let sentBridgeId = false;

    // Create a proxy WsSink that sends through the broker WS
    const phoneSink: WsSink = {
      send(data: string) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(data);
        }
      },
    };

    ws.addEventListener("open", () => {
      if (roomHash) {
        console.log("Auto-pair room active. Waiting for phone...");
      } else {
        console.log("Connected to broker, waiting for pair code...");
      }
      reconnectDelay = RECONNECT_BASE_MS;
    });

    ws.addEventListener("message", (event) => {
      let data: any;
      try {
        data = JSON.parse(event.data as string);
      } catch {
        return; // Skip non-JSON
      }

      // Handle broker control messages
      if (data.type === "code") {
        console.log(`\nPair code: ${data.code}\n`);
        console.log("Enter this code in Ekopo app > Settings > Claude CLI > Cloud Bridge");
        return;
      }

      if (data.type === "paired") {
        console.log("Phone connected! Ready to relay.");
        return;
      }

      if (data.type === "peer_disconnected") {
        console.log("Phone disconnected. Waiting for reconnection...");
        cleanupClient(clientKey);
        clientKey = Symbol("cloud-client");
        sentBridgeId = false;
        return;
      }

      // Handshake-gated bridge_id delivery: send only after receiving
      // capabilities or chat from phone (not on onopen — probes must be side-effect-free)
      if (bridgeId && !sentBridgeId && (data.type === "capabilities" || data.type === "chat")) {
        sentBridgeId = true;
        phoneSink.send(JSON.stringify({ type: "bridge_id", id: bridgeId }));
      }

      // Everything else is a phone message — process it
      processMessage(phoneSink, data, clientKey);
    });

    ws.addEventListener("close", () => {
      cleanupClient(clientKey);
      clientKey = Symbol("cloud-client");
      sentBridgeId = false;
      console.log(`Disconnected from broker. Reconnecting in ${reconnectDelay / 1000}s...`);
      setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
    });

    ws.addEventListener("error", (err) => {
      console.error("Broker connection error:", err);
    });
  }

  connect();
}
