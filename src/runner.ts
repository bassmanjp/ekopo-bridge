/**
 * Runner — Claude CLI execution + multi-turn tool orchestrator.
 *
 * Extracted from relay/server.ts. Accepts a duck-typed WS interface
 * so it works with both Bun.serve WS (direct mode) and cloud proxy.
 */

import {
  buildSystemPrompt,
  buildConversation,
  parseToolCalls,
  escapeToolResult,
  TOOL_SCHEMAS,
  type ParsedToolCall,
} from "./phone-tools";

const MAX_TOOL_ROUNDS = 5;
const NONCE_TIMEOUT_MS = 30_000;
const MAX_ACTIVE_NONCES = 10;

// ── Types ──

export interface WsSink {
  send: (data: string) => void;
}

export interface NonceEntry {
  tool: string;
  args: Record<string, unknown>;
  timer: ReturnType<typeof setTimeout>;
  resolve: (result: { approved: boolean; result?: unknown }) => void;
}

export interface ClientState {
  tools: Set<string>;
  protocolVersion: number;
  activeNonces: Map<string, NonceEntry>;
}

// ── Client State Management ──

const clients = new Map<unknown, ClientState>();

export function getOrCreateClient(key: unknown): ClientState {
  let state = clients.get(key);
  if (!state) {
    state = { tools: new Set(), protocolVersion: 1, activeNonces: new Map() };
    clients.set(key, state);
  }
  return state;
}

export function cleanupClient(key: unknown) {
  const state = clients.get(key);
  if (state) {
    for (const [, entry] of state.activeNonces) {
      clearTimeout(entry.timer);
      entry.resolve({ approved: false });
    }
    state.activeNonces.clear();
    clients.delete(key);
  }
}

// ── Claude CLI Execution ──

/** Stream Claude's output as deltas, returning the full collected text */
export async function streamClaude(
  ws: WsSink,
  prompt: string,
  systemPrompt: string,
): Promise<string> {
  const args = ["-p", prompt, "--output-format", "stream-json", "--include-partial-messages"];
  if (systemPrompt) {
    args.push("--system-prompt", systemPrompt);
  }

  const proc = Bun.spawn(["claude", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });

  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newlineIdx;
    while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);
      if (!line) continue;

      try {
        const parsed = JSON.parse(line);
        if (parsed.type === "assistant" && parsed.message?.content) {
          for (const block of parsed.message.content) {
            if (block.type === "text" && block.text) {
              fullText = block.text;
            }
          }
        } else if (parsed.type === "result" && parsed.result) {
          fullText = parsed.result;
        }
      } catch { /* skip malformed lines */ }
    }
  }

  // Final flush
  if (buffer.trim()) {
    try {
      const parsed = JSON.parse(buffer.trim());
      if (parsed.type === "result" && parsed.result) {
        fullText = parsed.result;
      }
    } catch { /* skip */ }
  }

  await proc.exited;
  return fullText;
}

// ── Tool Orchestration ──

export async function handleChat(
  ws: WsSink,
  clientState: ClientState,
  messages: { role: string; content: string }[],
) {
  const lastMessage = messages[messages.length - 1]?.content ?? "";
  if (!lastMessage) {
    ws.send(JSON.stringify({ type: "error", message: "Empty message" }));
    return;
  }

  const hasTools = clientState.tools.size > 0 && clientState.protocolVersion >= 2;
  const systemPrompt = hasTools
    ? buildSystemPrompt([...clientState.tools])
    : "";

  const turns: { role: string; content: string; tool?: string }[] = messages.map(
    (m) => ({ role: m.role, content: m.content }),
  );

  let parseFailures = 0;

  for (let round = 0; round < (hasTools ? MAX_TOOL_ROUNDS : 1); round++) {
    const prompt = hasTools ? buildConversation(turns) : lastMessage;
    const fullOutput = await streamClaude(ws, prompt, systemPrompt);

    if (!fullOutput) {
      ws.send(JSON.stringify({ type: "done" }));
      return;
    }

    if (!hasTools) {
      ws.send(JSON.stringify({ type: "delta", text: fullOutput }));
      ws.send(JSON.stringify({ type: "done" }));
      return;
    }

    const { calls, textParts } = parseToolCalls(fullOutput, clientState.tools);

    const textContent = textParts.join("").trim();
    if (textContent) {
      ws.send(JSON.stringify({ type: "delta", text: textContent }));
    }

    if (calls.length === 0) {
      if (fullOutput.includes("<tool_call>")) {
        parseFailures++;
        if (parseFailures >= 2) {
          ws.send(JSON.stringify({ type: "done" }));
          return;
        }
        turns.push({ role: "assistant", content: fullOutput });
        turns.push({
          role: "tool_result",
          tool: "system",
          content: "Error: tool_call block could not be parsed. Check JSON syntax and ensure the tool name is valid.",
        });
        continue;
      }
      ws.send(JSON.stringify({ type: "done" }));
      return;
    }

    turns.push({ role: "assistant", content: fullOutput });

    for (const call of calls) {
      if (call.tool === "push_file") {
        const result = await requestFilePush(ws, clientState, call);
        turns.push({
          role: "tool_result",
          tool: call.tool,
          content: escapeToolResult(JSON.stringify(result)),
        });
        continue;
      }

      const result = await requestToolExecution(ws, clientState, call);
      turns.push({
        role: "tool_result",
        tool: call.tool,
        content: escapeToolResult(JSON.stringify(result)),
      });
    }
  }

  ws.send(JSON.stringify({ type: "done" }));
}

/** Request tool execution from the phone and wait for result */
export function requestToolExecution(
  ws: WsSink,
  clientState: ClientState,
  call: ParsedToolCall,
): Promise<{ approved: boolean; result?: unknown; error?: string }> {
  if (clientState.activeNonces.size >= MAX_ACTIVE_NONCES) {
    return Promise.resolve({ approved: false, error: "Too many pending tool requests" });
  }

  const nonce = crypto.randomUUID();
  const schema = TOOL_SCHEMAS[call.tool];

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      clientState.activeNonces.delete(nonce);
      ws.send(JSON.stringify({ type: "tool_cancel", nonce }));
      resolve({ approved: false, error: "Tool request timed out" });
    }, NONCE_TIMEOUT_MS);

    clientState.activeNonces.set(nonce, {
      tool: call.tool,
      args: call.args,
      timer,
      resolve,
    });

    ws.send(
      JSON.stringify({
        type: "tool_request",
        nonce,
        tool: call.tool,
        args: call.args,
        tier: schema?.tier ?? 3,
      }),
    );
  });
}

/** Request file push to the phone */
export function requestFilePush(
  ws: WsSink,
  clientState: ClientState,
  call: ParsedToolCall,
): Promise<{ approved: boolean; saved?: boolean; path?: string; error?: string }> {
  if (clientState.activeNonces.size >= MAX_ACTIVE_NONCES) {
    return Promise.resolve({ approved: false, error: "Too many pending tool requests" });
  }

  const filename = String(call.args.filename ?? "file.txt");
  const content = String(call.args.content ?? "");

  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
    return Promise.resolve({ approved: false, error: "Invalid filename" });
  }

  const sizeBytes = new TextEncoder().encode(content).length;
  if (sizeBytes > 1_048_576) {
    return Promise.resolve({ approved: false, error: "File exceeds 1MB limit" });
  }

  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const mimeMap: Record<string, string> = {
    txt: "text/plain",
    md: "text/markdown",
    json: "application/json",
    csv: "text/csv",
    html: "text/html",
    css: "text/css",
    js: "text/javascript",
    ts: "text/typescript",
  };

  const nonce = crypto.randomUUID();

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      clientState.activeNonces.delete(nonce);
      ws.send(JSON.stringify({ type: "tool_cancel", nonce }));
      resolve({ approved: false, error: "File push timed out" });
    }, NONCE_TIMEOUT_MS);

    clientState.activeNonces.set(nonce, {
      tool: "push_file",
      args: call.args,
      timer,
      resolve,
    });

    ws.send(
      JSON.stringify({
        type: "file_push",
        nonce,
        filename,
        content,
        mimeType: mimeMap[ext] ?? "application/octet-stream",
        sizeBytes,
      }),
    );
  });
}

// ── Message Processor (shared between direct and cloud modes) ──

export function processMessage(
  ws: WsSink,
  data: any,
  clientKey: unknown,
): void {
  const clientState = getOrCreateClient(clientKey);

  switch (data.type) {
    case "capabilities": {
      if (data.protocolVersion >= 2 && Array.isArray(data.tools)) {
        clientState.protocolVersion = data.protocolVersion;
        clientState.tools = new Set(
          data.tools.filter((t: string) => t in TOOL_SCHEMAS),
        );
      }
      break;
    }

    case "chat": {
      handleChat(ws, clientState, data.messages ?? []).catch((err) => {
        ws.send(JSON.stringify({ type: "error", message: String(err) }));
      });
      break;
    }

    case "tool_result": {
      const nonce = data.nonce;
      if (!nonce || typeof nonce !== "string") break;

      const entry = clientState.activeNonces.get(nonce);
      if (!entry) break;

      clearTimeout(entry.timer);
      clientState.activeNonces.delete(nonce);

      if (data.approved) {
        entry.resolve({ approved: true, result: data.result });
      } else {
        entry.resolve({ approved: false, error: "User denied" });
      }
      break;
    }

    case "file_result": {
      const nonce = data.nonce;
      if (!nonce || typeof nonce !== "string") break;

      const entry = clientState.activeNonces.get(nonce);
      if (!entry) break;

      clearTimeout(entry.timer);
      clientState.activeNonces.delete(nonce);

      entry.resolve({
        approved: true,
        saved: data.saved,
        path: data.path,
      });
      break;
    }
  }
}
