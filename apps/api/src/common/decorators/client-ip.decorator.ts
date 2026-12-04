import { isIP } from "node:net";
import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { Request } from "express";

function normalizeIp(ip: string): string {
  let clean = ip.trim();
  // IPv4-mapped IPv6 addresses (e.g. "::ffff:127.0.0.1" -> "127.0.0.1")
  if (clean.toLowerCase().startsWith("::ffff:") && isIP(clean.slice(7)) === 4) {
    clean = clean.slice(7);
  }
  return clean;
}

/**
 * The header a trusted edge proxy puts the visitor's IP in, such as
 * "cf-connecting-ip" behind Cloudflare. Only set CLIENT_IP_HEADER when every
 * request reaches the server through that proxy (a Cloudflare Tunnel, or a
 * firewall that only lets Cloudflare's addresses in): anyone who can reach the
 * server directly could otherwise write any IP into the header.
 */
export function clientIpHeader(): string | null {
  const name = process.env.CLIENT_IP_HEADER?.trim().toLowerCase();
  return name ? name : null;
}

export function extractClientIp(req: Request): string {
  const header = clientIpHeader();
  if (header) {
    const raw = req.headers[header];
    const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
    if (value && isIP(normalizeIp(value))) return normalizeIp(value);
  }

  // Otherwise Express resolves req.ip from X-Forwarded-For according to the
  // "trust proxy" setting (TRUST_PROXY)
  const ip = normalizeIp(req.ip || req.socket.remoteAddress || "");
  return ip || "127.0.0.1";
}

/**
 * The key a client is rate limited under. An IPv6 address counts as its /64,
 * because one home connection or server is usually given a whole /64 and could
 * otherwise use a new address for every request.
 */
export function rateLimitKey(ip: string): string {
  const clean = normalizeIp(ip);
  if (isIP(clean) !== 6) return clean || "127.0.0.1";
  return `${ipv6Prefix64(clean)}::/64`;
}

// The first four 16-bit groups of an IPv6 address, written out in full
function ipv6Prefix64(ip: string): string {
  const withoutZone = ip.split("%")[0] ?? ip;
  const [head = "", tail = ""] = withoutZone.split("::", 2);
  const headGroups = head ? head.split(":") : [];
  const tailGroups = withoutZone.includes("::") && tail ? tail.split(":") : [];
  // An embedded IPv4 tail ("::1.2.3.4") counts as two groups
  const count = (groups: string[]) =>
    groups.reduce((n, g) => n + (g.includes(".") ? 2 : 1), 0);
  const missing = withoutZone.includes("::")
    ? 8 - count(headGroups) - count(tailGroups)
    : 0;
  const groups = [...headGroups, ...Array<string>(Math.max(0, missing)).fill("0"), ...tailGroups];
  return groups
    .slice(0, 4)
    .map((g) => (g.includes(".") ? "0" : g.toLowerCase().replace(/^0+(?=.)/, "")))
    .join(":");
}

export const ClientIp = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const req = ctx.switchToHttp().getRequest<Request>();
    return extractClientIp(req);
  },
);
