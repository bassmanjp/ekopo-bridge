/**
 * Bridge Identity — Generate or load a stable UUID v4 from ~/.ekopo-bridge-id.
 *
 * The bridge ID is the root secret for auto-pairing. Phone stores it,
 * both sides compute SHA256(id) to derive the named room on the broker.
 */

import { readFileSync, writeFileSync, renameSync, unlinkSync, existsSync } from "fs";
import { join } from "path";
import { homedir } from "os";

const ID_PATH = join(homedir(), ".ekopo-bridge-id");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function loadOrCreateBridgeId(): string {
  try {
    const existing = readFileSync(ID_PATH, "utf-8").trim();
    if (UUID_RE.test(existing)) return existing;
  } catch {
    // File doesn't exist or unreadable — generate new
  }

  const id = crypto.randomUUID();
  const tmp = `${ID_PATH}.tmp`;
  writeFileSync(tmp, id + "\n", { mode: 0o600 });
  renameSync(tmp, ID_PATH);
  return id;
}

export function resetBridgeId(): string {
  try { unlinkSync(ID_PATH); } catch { /* doesn't exist */ }
  return loadOrCreateBridgeId();
}

export function getBridgeIdPath(): string {
  return ID_PATH;
}
