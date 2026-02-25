import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { readFileSync, writeFileSync, unlinkSync, existsSync } from "fs";
import { join } from "path";
import { homedir } from "os";

import { loadOrCreateBridgeId, resetBridgeId, getBridgeIdPath } from "./identity";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ID_PATH = getBridgeIdPath();

// Use a test-specific path to avoid clobbering real bridge ID
// We'll back up and restore if one exists
let backup: string | null = null;

beforeEach(() => {
  try {
    backup = readFileSync(ID_PATH, "utf-8");
    unlinkSync(ID_PATH);
  } catch {
    backup = null;
  }
});

afterEach(() => {
  try { unlinkSync(ID_PATH); } catch {}
  if (backup !== null) {
    writeFileSync(ID_PATH, backup, { mode: 0o600 });
  }
});

describe("bridge identity", () => {
  it("creates file on first call and returns valid UUID v4", () => {
    const id = loadOrCreateBridgeId();
    expect(UUID_RE.test(id)).toBe(true);
    expect(existsSync(ID_PATH)).toBe(true);
  });

  it("returns same ID on second call", () => {
    const id1 = loadOrCreateBridgeId();
    const id2 = loadOrCreateBridgeId();
    expect(id1).toBe(id2);
  });

  it("regenerates if file is corrupted", () => {
    writeFileSync(ID_PATH, "not-a-uuid\n", { mode: 0o600 });
    const id = loadOrCreateBridgeId();
    expect(UUID_RE.test(id)).toBe(true);
    expect(id).not.toBe("not-a-uuid");
  });

  it("regenerates if file is empty", () => {
    writeFileSync(ID_PATH, "", { mode: 0o600 });
    const id = loadOrCreateBridgeId();
    expect(UUID_RE.test(id)).toBe(true);
  });

  it("resetBridgeId creates a new UUID different from the old one", () => {
    const old = loadOrCreateBridgeId();
    const fresh = resetBridgeId();
    expect(UUID_RE.test(fresh)).toBe(true);
    expect(fresh).not.toBe(old);
  });
});
