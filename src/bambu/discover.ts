import net from "node:net";
import { networkInterfaces } from "node:os";
import tls from "node:tls";

const PORT = 8883;
const CONNECT_TIMEOUT_MS = 1200;
const TLS_TIMEOUT_MS = 4000;

/**
 * Finds Bambu Lab printers on the local /24 networks by their MQTT port, and names each by the serial number
 * in its TLS certificate. Works while Bambu Studio holds the SSDP discovery port, and needs no credentials.
 */
export async function discoverPrinters(): Promise<Map<string, string>> {
  const hosts = localHosts();
  const open = (await Promise.all(hosts.map(async (host) => (await portOpen(host)) ? host : null)))
    .filter((host): host is string => host !== null);
  const found = new Map<string, string>();
  for (const host of open) {
    const serial = await certificateName(host);
    if (serial) found.set(serial, host);
  }
  return found;
}

function localHosts(): string[] {
  const prefixes = new Set<string>();
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== "IPv4" || address.internal) continue;
      const [a, b] = address.address.split(".").map(Number);
      const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
      if (isPrivate) prefixes.add(address.address.split(".").slice(0, 3).join("."));
    }
  }
  return [...prefixes].flatMap((prefix) => Array.from({ length: 254 }, (_, index) => `${prefix}.${index + 1}`));
}

function portOpen(host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port: PORT, timeout: CONNECT_TIMEOUT_MS });
    const finish = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.on("connect", () => finish(true));
    socket.on("timeout", () => finish(false));
    socket.on("error", () => finish(false));
  });
}

function certificateName(host: string): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = tls.connect({ host, port: PORT, rejectUnauthorized: false, timeout: TLS_TIMEOUT_MS }, () => {
      const name = socket.getPeerCertificate().subject?.CN;
      socket.destroy();
      resolve(typeof name === "string" && /^[0-9A-Z]{8,}$/.test(name) ? name : null);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(null);
    });
    socket.on("error", () => resolve(null));
  });
}
