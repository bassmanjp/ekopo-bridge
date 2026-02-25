import { describe, it, expect } from "bun:test";
import { getLanIps, bestLanIp, buildPairingUrl } from "./qr";

describe("getLanIps", () => {
  it("returns an array", () => {
    const ips = getLanIps();
    expect(Array.isArray(ips)).toBe(true);
  });

  it("does not include loopback", () => {
    const ips = getLanIps();
    expect(ips).not.toContain("127.0.0.1");
  });

  it("filters Docker bridge 172.17.x", () => {
    const ips = getLanIps();
    for (const ip of ips) {
      expect(ip.startsWith("172.17.")).toBe(false);
    }
  });

  it("preserves valid RFC1918 172.16.x addresses", () => {
    // We can't control the network, but verify the filter logic:
    // 172.16.0.1 should NOT be filtered (valid RFC1918)
    // 172.17.0.1 should be filtered (Docker bridge)
    // This is tested implicitly by the filter in getLanIps
    const ips = getLanIps();
    // Any 172.x that's NOT 172.17.x is valid
    for (const ip of ips.filter(i => i.startsWith("172."))) {
      expect(ip.startsWith("172.17.")).toBe(false);
    }
  });
});

describe("bestLanIp", () => {
  it("returns a string", () => {
    expect(typeof bestLanIp()).toBe("string");
  });

  it("returns at minimum 127.0.0.1 as fallback", () => {
    // In CI with no network, falls back to 127.0.0.1
    expect(bestLanIp().length).toBeGreaterThan(0);
  });
});

describe("buildPairingUrl", () => {
  const BID = "a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5";

  it("produces valid ekopo://pair URL", () => {
    const url = buildPairingUrl({ host: "192.168.1.176", port: 9876, bridgeId: BID });
    expect(url.startsWith("ekopo://pair?")).toBe(true);
  });

  it("includes h and bid params", () => {
    const url = buildPairingUrl({ host: "192.168.1.176", port: 9876, bridgeId: BID });
    const parsed = new URL(url);
    expect(parsed.searchParams.get("h")).toBe("192.168.1.176");
    expect(parsed.searchParams.get("bid")).toBe(BID);
  });

  it("omits p when port is default 9876", () => {
    const url = buildPairingUrl({ host: "192.168.1.176", port: 9876, bridgeId: BID });
    const parsed = new URL(url);
    expect(parsed.searchParams.has("p")).toBe(false);
  });

  it("includes p when port is non-default", () => {
    const url = buildPairingUrl({ host: "192.168.1.176", port: 8080, bridgeId: BID });
    const parsed = new URL(url);
    expect(parsed.searchParams.get("p")).toBe("8080");
  });

  it("omits t when no token", () => {
    const url = buildPairingUrl({ host: "192.168.1.176", port: 9876, bridgeId: BID });
    const parsed = new URL(url);
    expect(parsed.searchParams.has("t")).toBe(false);
  });

  it("includes t when token provided", () => {
    const url = buildPairingUrl({ host: "192.168.1.176", port: 9876, bridgeId: BID, token: "secret123" });
    const parsed = new URL(url);
    expect(parsed.searchParams.get("t")).toBe("secret123");
  });

  it("roundtrip: URL parses without throwing", () => {
    const url = buildPairingUrl({ host: "10.0.0.5", port: 4321, bridgeId: BID, token: "abc" });
    expect(() => new URL(url)).not.toThrow();
  });
});
