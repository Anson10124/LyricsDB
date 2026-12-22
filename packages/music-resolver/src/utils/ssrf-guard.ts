import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfError";
  }
}

/**
 * Checks whether an IPv4 address is in a private, loopback, or reserved range.
 */
function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => parseInt(p, 10));
  if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) {
    return true; // Malformed IPv4 is treated as unsafe
  }

  const [a, b] = parts as [number, number, number, number];

  // 0.0.0.0/8 (Current network)
  if (a === 0) return true;
  // 10.0.0.0/8 (Private network)
  if (a === 10) return true;
  // 127.0.0.0/8 (Loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (Link-local / AWS IMDS / Cloud Metadata)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (Private network: 172.16.0.0 - 172.31.255.255)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16 (Private network)
  if (a === 192 && b === 168) return true;
  // 100.64.0.0/10 (Carrier-grade NAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 224.0.0.0/4 (Multicast) & 240.0.0.0/4 (Reserved)
  if (a >= 224) return true;

  return false;
}

/**
 * The IPv4 address an IPv6 one stands for, or null: IPv4-mapped
 * (::ffff:127.0.0.1), IPv4-compatible (::127.0.0.1) and NAT64
 * (64:ff9b::127.0.0.1). new URL() rewrites the dotted part in hex
 * (::ffff:7f00:1), so both spellings are read in that form.
 */
function embeddedIPv4(ip: string): string | null {
  const canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const match = /^(?:::ffff:|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!match) return null;
  const [high, low] = [parseInt(match[1]!, 16), parseInt(match[2]!, 16)];
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

/**
 * Checks whether an IPv6 address is in a private, loopback, or reserved range.
 */
function isPrivateIPv6(ip: string): boolean {
  // Without a zone (fe80::1%eth0), which a URL can't hold
  const cleanIp = ip.toLowerCase().trim().replace(/%.*$/, "");

  // Loopback (::1) or Unspecified (::)
  if (cleanIp === "::1" || cleanIp === "::" || cleanIp === "0:0:0:0:0:0:0:1") {
    return true;
  }

  const ipv4 = embeddedIPv4(cleanIp);
  if (ipv4) return isPrivateIPv4(ipv4);

  // Unique local address (fc00::/7 -> fc00... to fdff...)
  if (cleanIp.startsWith("fc") || cleanIp.startsWith("fd")) {
    return true;
  }

  // Link-local unicast (fe80::/10)
  if (
    cleanIp.startsWith("fe8") ||
    cleanIp.startsWith("fe9") ||
    cleanIp.startsWith("fea") ||
    cleanIp.startsWith("feb")
  ) {
    return true;
  }

  // Multicast (ff00::/8)
  if (cleanIp.startsWith("ff")) {
    return true;
  }

  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "instance-data",
]);

/**
 * Validates whether a given URL is safe for outbound server-side fetching.
 * Protects against Server-Side Request Forgery (SSRF) targeting internal networks and metadata services.
 */
export function isSafeUrl(urlString: string): boolean {
  if (!urlString || typeof urlString !== "string") {
    return false;
  }

  try {
    const parsed = new URL(urlString.trim());

    // Only HTTP and HTTPS protocols are permitted
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }

    // Only standard web ports permitted (or default 80/443)
    if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
      return false;
    }

    const hostname = parsed.hostname.toLowerCase().trim();

    if (!hostname) {
      return false;
    }

    // Check blocked named hosts
    if (
      BLOCKED_HOSTNAMES.has(hostname) ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".internal") ||
      hostname.endsWith(".local")
    ) {
      return false;
    }

    // Strip square brackets from IPv6 hostnames
    const ipCandidate = hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;

    const ipVersion = isIP(ipCandidate);
    if (ipVersion === 4) {
      return !isPrivateIPv4(ipCandidate);
    }
    if (ipVersion === 6) {
      return !isPrivateIPv6(ipCandidate);
    }

    // Check for decimal / octal / hex IP representations (e.g., 2130706433 = 127.0.0.1 or 0x7f000001)
    if (/^\d+$/.test(hostname) || /^0x[0-9a-fA-F]+$/i.test(hostname)) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Asserts that a URL is safe for outbound requests.
 * Throws `SsrfError` if the URL is unsafe or targeting private network ranges.
 */
export function assertSafeUrl(urlString: string): void {
  if (!isSafeUrl(urlString)) {
    throw new SsrfError(
      `Outbound request blocked: URL "${urlString}" is invalid or targets a restricted host/network.`,
    );
  }
}

// Whether a resolved address is private, loopback, link-local or reserved
export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true;
}

type Lookup = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<Array<{ address: string; family: number }>>;

// Longest a lookup may hold up a request; past it the request goes ahead and
// does its own lookup
const LOOKUP_TIMEOUT_MS = 2_000;
// Verdicts are reused for a minute, so busy hosts aren't looked up per request
const VERDICT_TTL_MS = 60_000;
const MAX_CACHED_VERDICTS = 500;
const safeHosts = new Map<string, number>();

/**
 * assertSafeUrl, plus a DNS lookup of the host: a public-looking name that
 * points at a private address (127.0.0.1.nip.io, an internal record) is
 * refused too. A name that doesn't resolve in time is left for the request
 * itself to fail on.
 */
export async function assertSafeResolvedUrl(
  urlString: string,
  lookup: Lookup = dnsLookup as Lookup,
  signal?: AbortSignal,
): Promise<void> {
  assertSafeUrl(urlString);
  const hostname = new URL(urlString.trim()).hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname)) return;

  const custom = lookup !== (dnsLookup as Lookup);
  const checkedAt = safeHosts.get(hostname);
  if (!custom && checkedAt && Date.now() - checkedAt < VERDICT_TTL_MS) return;

  let addresses: Array<{ address: string }>;
  try {
    addresses = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("lookup timed out")), LOOKUP_TIMEOUT_MS);
      const onAbort = () => reject(signal?.reason);
      signal?.addEventListener("abort", onAbort, { once: true });
      lookup(hostname, { all: true, verbatim: true })
        .then(resolve, reject)
        .finally(() => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
        });
    });
  } catch {
    return;
  }
  if (addresses.some(({ address }) => isPrivateAddress(address))) {
    safeHosts.delete(hostname);
    throw new SsrfError(
      `Outbound request blocked: "${hostname}" resolves to a restricted network address.`,
    );
  }
  if (!custom) {
    if (safeHosts.size >= MAX_CACHED_VERDICTS) safeHosts.clear();
    safeHosts.set(hostname, Date.now());
  }
}
