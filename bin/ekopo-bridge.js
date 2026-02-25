#!/usr/bin/env node

/**
 * Ekopo Bridge launcher — ensures bun is available, then runs the bridge.
 *
 * The bridge server uses Bun APIs (Bun.serve, Bun.spawn) for WebSocket
 * and Claude CLI execution. This wrapper checks for bun and offers to
 * install it if missing.
 */

import { execSync, spawn as nodeSpawn } from "child_process";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const bridgeEntry = join(__dirname, "..", "src", "index.ts");

function hasBun() {
  try {
    execSync("bun --version", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function installBun() {
  console.log("Ekopo Bridge requires Bun (fast JS runtime).");
  console.log("Installing bun...\n");
  try {
    execSync("curl -fsSL https://bun.sh/install | bash", { stdio: "inherit" });
    // Source the new PATH
    const home = process.env.HOME || process.env.USERPROFILE;
    process.env.PATH = `${home}/.bun/bin:${process.env.PATH}`;
    return hasBun();
  } catch (err) {
    console.error("\nFailed to install bun. Install manually: https://bun.sh");
    process.exit(1);
  }
}

if (!hasBun()) {
  if (!installBun()) {
    console.error("Bun installation failed. Install manually: https://bun.sh");
    process.exit(1);
  }
  console.log("\nBun installed. Starting bridge...\n");
}

// Forward all args to the actual bridge
const args = process.argv.slice(2);
const child = nodeSpawn("bun", ["run", bridgeEntry, ...args], {
  stdio: "inherit",
  env: process.env,
});

child.on("exit", (code) => process.exit(code ?? 0));
child.on("error", (err) => {
  console.error("Failed to start bridge:", err.message);
  process.exit(1);
});
