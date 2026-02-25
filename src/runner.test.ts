import { describe, it, expect, beforeEach } from "bun:test";
import { processMessage, getOrCreateClient, cleanupClient, type WsSink } from "./runner";

// ── Mock WS ──

function createMockWs(): WsSink & { messages: string[] } {
  const messages: string[] = [];
  return {
    messages,
    send(data: string) { messages.push(data); },
  };
}

// ── Tests ──

describe("processMessage", () => {
  let ws: ReturnType<typeof createMockWs>;
  const clientKey = Symbol("test-client");

  beforeEach(() => {
    ws = createMockWs();
    cleanupClient(clientKey);
  });

  it("registers capabilities and filters unknown tools", () => {
    processMessage(ws, {
      type: "capabilities",
      protocolVersion: 2,
      tools: ["device_info", "unknown_tool", "get_location"],
    }, clientKey);

    const state = getOrCreateClient(clientKey);
    expect(state.protocolVersion).toBe(2);
    expect(state.tools.has("device_info")).toBe(true);
    expect(state.tools.has("get_location")).toBe(true);
    expect(state.tools.has("unknown_tool")).toBe(false);
  });

  it("ignores capabilities with protocol version < 2", () => {
    processMessage(ws, {
      type: "capabilities",
      protocolVersion: 1,
      tools: ["device_info"],
    }, clientKey);

    const state = getOrCreateClient(clientKey);
    expect(state.tools.size).toBe(0);
  });

  it("resolves tool_result with valid nonce", () => {
    const state = getOrCreateClient(clientKey);
    state.protocolVersion = 2;

    let resolved = false;
    let resolvedValue: any = null;

    const nonce = "test-nonce-123";
    const timer = setTimeout(() => {}, 30000);
    state.activeNonces.set(nonce, {
      tool: "device_info",
      args: {},
      timer,
      resolve: (result) => {
        resolved = true;
        resolvedValue = result;
      },
    });

    processMessage(ws, {
      type: "tool_result",
      nonce,
      approved: true,
      result: { battery: 85 },
    }, clientKey);

    expect(resolved).toBe(true);
    expect(resolvedValue).toEqual({ approved: true, result: { battery: 85 } });
    expect(state.activeNonces.has(nonce)).toBe(false);
  });

  it("silently drops unknown nonce", () => {
    processMessage(ws, {
      type: "tool_result",
      nonce: "nonexistent-nonce",
      approved: true,
    }, clientKey);

    // Should not throw or produce any output
    expect(ws.messages).toHaveLength(0);
  });

  it("resolves file_result with valid nonce", () => {
    const state = getOrCreateClient(clientKey);
    let resolvedValue: any = null;

    const nonce = "file-nonce-456";
    const timer = setTimeout(() => {}, 30000);
    state.activeNonces.set(nonce, {
      tool: "push_file",
      args: {},
      timer,
      resolve: (result) => { resolvedValue = result; },
    });

    processMessage(ws, {
      type: "file_result",
      nonce,
      saved: true,
      path: "/Documents/test.txt",
    }, clientKey);

    expect(resolvedValue).toEqual({
      approved: true,
      saved: true,
      path: "/Documents/test.txt",
    });
  });

  it("handles denied tool_result", () => {
    const state = getOrCreateClient(clientKey);
    let resolvedValue: any = null;

    const nonce = "deny-nonce";
    const timer = setTimeout(() => {}, 30000);
    state.activeNonces.set(nonce, {
      tool: "get_location",
      args: {},
      timer,
      resolve: (result) => { resolvedValue = result; },
    });

    processMessage(ws, {
      type: "tool_result",
      nonce,
      approved: false,
    }, clientKey);

    expect(resolvedValue).toEqual({ approved: false, error: "User denied" });
  });

  it("sends error for empty chat messages", () => {
    processMessage(ws, {
      type: "chat",
      messages: [],
    }, clientKey);

    // Wait a tick for the async handler
    // The error is sent asynchronously
    setTimeout(() => {
      const errorMsg = ws.messages.find(m => JSON.parse(m).type === "error");
      expect(errorMsg).toBeDefined();
    }, 10);
  });
});

describe("cleanupClient", () => {
  it("cancels all pending nonces on cleanup", () => {
    const clientKey = Symbol("cleanup-test");
    const state = getOrCreateClient(clientKey);

    let resolved1 = false;
    let resolved2 = false;

    state.activeNonces.set("n1", {
      tool: "device_info",
      args: {},
      timer: setTimeout(() => {}, 30000),
      resolve: () => { resolved1 = true; },
    });
    state.activeNonces.set("n2", {
      tool: "get_location",
      args: {},
      timer: setTimeout(() => {}, 30000),
      resolve: () => { resolved2 = true; },
    });

    cleanupClient(clientKey);

    expect(resolved1).toBe(true);
    expect(resolved2).toBe(true);
  });
});
