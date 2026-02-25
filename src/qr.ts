/**
 * QR Code Pairing — Generate a pairing QR code (terminal + PNG file).
 *
 * The QR encodes an ekopo://pair?... URL that the phone app can scan
 * to auto-configure LAN URL + bridge ID + cloud — zero typing.
 */

import { networkInterfaces } from "os";
import { join } from "path";
import { tmpdir } from "os";
import QRCode from "qrcode";

/** Filter: exclude loopback + Docker bridge (172.17.x). Keep all RFC1918. */
export function getLanIps(): string[] {
  const result: string[] = [];
  for (const addrs of Object.values(networkInterfaces() ?? {})) {
    for (const a of addrs ?? []) {
      if (a.family === "IPv4" && !a.internal && !a.address.startsWith("172.17."))
        result.push(a.address);
    }
  }
  return result;
}

/** Pick the best LAN IP: prefer 192.168.x, then 10.x, then first available. */
export function bestLanIp(): string {
  const ips = getLanIps();
  return ips.find(ip => ip.startsWith("192.168."))
    ?? ips.find(ip => ip.startsWith("10."))
    ?? ips[0] ?? "127.0.0.1";
}

const DEFAULT_PORT = 9876;

export function buildPairingUrl(opts: {
  host: string; port: number; bridgeId: string; token?: string;
}): string {
  const params = new URLSearchParams();
  params.set("h", opts.host);
  if (opts.port !== DEFAULT_PORT) params.set("p", String(opts.port));
  params.set("bid", opts.bridgeId);
  if (opts.token) params.set("t", opts.token);
  return `ekopo://pair?${params}`;
}

export async function printPairingQr(opts: {
  port: number; bridgeId: string; token?: string;
}): Promise<void> {
  const host = bestLanIp();
  const url = buildPairingUrl({ host, port: opts.port, bridgeId: opts.bridgeId, token: opts.token });
  const allIps = getLanIps();

  console.log("\n┌─ QR Pairing ─────────────────────────────┐");
  console.log("│ Scan this QR in Ekopo app > Settings      │");
  console.log("└───────────────────────────────────────────┘\n");

  const terminalQr = await QRCode.toString(url, { type: "terminal", small: true });
  console.log(terminalQr);

  console.log(`\n  LAN: ws://${host}:${opts.port}`);
  if (allIps.length > 1) console.log(`  All IPs: ${allIps.join(", ")}`);
  console.log(`  Bridge: ${opts.bridgeId.slice(0, 8)}...`);
  console.log(`  Press 'q' to show QR again\n`);
}

/**
 * Save the QR code as a PNG file. Returns the file path.
 * Claude Code can then show this image to the user.
 */
export async function savePairingQr(opts: {
  port: number; bridgeId: string; token?: string;
}): Promise<string> {
  const host = bestLanIp();
  const url = buildPairingUrl({ host, port: opts.port, bridgeId: opts.bridgeId, token: opts.token });
  const filePath = join(tmpdir(), "ekopo-bridge-qr.png");

  await QRCode.toFile(filePath, url, {
    type: "png",
    width: 400,
    margin: 2,
    color: { dark: "#000000", light: "#ffffff" },
  });

  return filePath;
}
