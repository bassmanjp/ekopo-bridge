#!/usr/bin/env bun
/**
 * Ekopo Bridge CLI — Connect your phone to Claude Code.
 *
 * Usage:
 *   npx ekopo-bridge                      # Dual mode: LAN + Cloud (default)
 *   npx ekopo-bridge --direct             # LAN only (backward compat)
 *   npx ekopo-bridge --broker=wss://...   # Custom broker URL
 *   npx ekopo-bridge --direct --port=9876 # Custom port
 *   npx ekopo-bridge --reset-id           # Regenerate bridge identity
 */

import { startCloud } from "./cloud";
import { startDirect } from "./direct";
import { loadOrCreateBridgeId, resetBridgeId } from "./identity";
import { printPairingQr, savePairingQr } from "./qr";

function parseArgs(argv: string[]): {
  direct: boolean;
  resetId: boolean;
  broker?: string;
  port?: number;
  token?: string;
} {
  const result: ReturnType<typeof parseArgs> = { direct: false, resetId: false };

  for (const arg of argv.slice(2)) {
    if (arg === "--direct") {
      result.direct = true;
    } else if (arg === "--reset-id") {
      result.resetId = true;
    } else if (arg.startsWith("--broker=")) {
      result.broker = arg.slice("--broker=".length);
    } else if (arg.startsWith("--port=")) {
      result.port = parseInt(arg.slice("--port=".length));
    } else if (arg.startsWith("--token=")) {
      result.token = arg.slice("--token=".length);
    } else if (arg === "--help" || arg === "-h") {
      console.log(`
Ekopo Bridge — Connect your phone to Claude Code

Usage:
  ekopo-bridge                     Dual mode: LAN + Cloud (default)
  ekopo-bridge --direct            LAN direct mode only
  ekopo-bridge --broker=wss://...  Custom broker URL
  ekopo-bridge --direct --port=N   Custom port (default: 9876)
  ekopo-bridge --direct --token=X  Require auth token
  ekopo-bridge --reset-id          Regenerate bridge identity
`);
      process.exit(0);
    }
  }

  return result;
}

const args = parseArgs(process.argv);

// Handle --reset-id
if (args.resetId) {
  const newId = resetBridgeId();
  console.log(`Bridge identity reset. New ID: ${newId.slice(0, 8)}...`);
}

// Load bridge identity
const bridgeId = loadOrCreateBridgeId();

console.log("Ekopo Bridge v1.5");

const port = args.port ?? parseInt(process.env.PORT ?? "9876");

if (args.direct) {
  console.log("Mode: Direct (LAN only)\n");
  startDirect({ port: args.port, token: args.token, bridgeId });
} else {
  console.log("Mode: Dual (LAN + Cloud)\n");
  // Start both LAN and Cloud simultaneously
  startDirect({ port: args.port, token: args.token, bridgeId });
  startCloud({ broker: args.broker, bridgeId });
}

// Save QR as PNG file (for Claude Code / non-interactive use)
const qrPath = await savePairingQr({ port, bridgeId, token: args.token });
console.log(`\n📱 QR code saved to: ${qrPath}`);
console.log(`   Open this file and scan it with the Ekopo app.\n`);

// Print QR in terminal too (for interactive terminal use)
if (process.stdout.isTTY) {
  await printPairingQr({ port, bridgeId, token: args.token });
}

// Listen for 'q' keypress to reprint QR
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on("data", (key: Buffer) => {
    const ch = key.toString();
    if (ch === "q" || ch === "Q") {
      printPairingQr({ port, bridgeId, token: args.token });
    } else if (ch === "\u0003") {
      // Ctrl+C
      process.exit();
    }
  });
}
