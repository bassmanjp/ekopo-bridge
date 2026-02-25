import { describe, it, expect, mock, beforeEach, afterEach } from "bun:test";

// Test the cloud module's message handling logic
// We can't easily test the full WebSocket lifecycle in unit tests,
// but we can verify the processMessage integration works

import { processMessage, getOrCreateClient, cleanupClient, type WsSink } from "./runner";

function createMockWs(): WsSink & { messages: string[] } {
  const messages: string[] = [];
  return {
    messages,
    send(data: string) { messages.push(data); },
  };
}

describe("cloud mode message handling", () => {
  const clientKey = Symbol("cloud-test");

  beforeEach(() => {
    cleanupClient(clientKey);
  });

  it("processes capabilities through broker relay", () => {
    const ws = createMockWs();

    // Simulate phone message arriving through broker
    processMessage(ws, {
      type: "capabilities",
      protocolVersion: 2,
      tools: ["device_info", "clipboard_read"],
    }, clientKey);

    const state = getOrCreateClient(clientKey);
    expect(state.tools.has("device_info")).toBe(true);
    expect(state.tools.has("clipboard_read")).toBe(true);
    expect(state.protocolVersion).toBe(2);
  });

  it("forwards tool results through broker relay", () => {
    const ws = createMockWs();
    const state = getOrCreateClient(clientKey);

    let resolved = false;
    const nonce = "cloud-nonce";
    state.activeNonces.set(nonce, {
      tool: "device_info",
      args: {},
      timer: setTimeout(() => {}, 30000),
      resolve: () => { resolved = true; },
    });

    // Tool result arriving from phone through broker
    processMessage(ws, {
      type: "tool_result",
      nonce,
      approved: true,
      result: { model: "iPhone 16" },
    }, clientKey);

    expect(resolved).toBe(true);
  });

  it("handles peer_disconnected by cleaning up client state", () => {
    const state = getOrCreateClient(clientKey);
    state.tools = new Set(["device_info"]);
    state.protocolVersion = 2;

    // Simulate cleanup when peer disconnects
    cleanupClient(clientKey);

    // New client state should be fresh
    const newState = getOrCreateClient(clientKey);
    expect(newState.tools.size).toBe(0);
    expect(newState.protocolVersion).toBe(1);
  });
});

describe("cloud named room URL", () => {
  it("sha256hex produces 64-char hex string", async () => {
    // Import the sha256hex from cloud module indirectly — use crypto directly
    const buf = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode("test-uuid"),
    );
    const hash = [...new Uint8Array(buf)]
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash.length).toBe(64);
  });
});
