/**
 * SSRF protection helpers for remote media downloads:
 * private/reserved IPv4/IPv6 detection, obfuscated IPv4 decoding, and DNS-checked URL validation.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

const BLOCKED_HOSTNAMES = /(?:^|\.)(?:localhost|local|internal)$/i;

function isPrivateIpv4Octets(a, b, c, d) {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return a >= 224;
}

function isAllNumericDottedHost(host) {
  const parts = host.split(".");
  return parts.length >= 2 && parts.every((p) => /^(?:0x[0-9a-f]+|\d+)$/i.test(p));
}

function parseObfuscatedIpv4(host) {
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    const val = Number(host);
    if (!Number.isInteger(val) || val < 0 || val > 0xffffffff) return [127, 0, 0, 1];
    return [(val >>> 24) & 255, (val >>> 16) & 255, (val >>> 8) & 255, val & 255];
  }
  const parts = host.split(".");
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(?:0x[0-9a-f]+|0[0-7]*|[1-9]\d*)$/i.test(p))) {
    const nums = parts.map((p) =>
      p.toLowerCase().startsWith("0x")
        ? Number.parseInt(p, 16)
        : p.length > 1 && p.startsWith("0")
          ? Number.parseInt(p, 8)
          : Number.parseInt(p, 10)
    );
    if (parts.length === 4) return nums;
    const last = nums[nums.length - 1];
    if (parts.length === 2) {
      if (nums[0] > 255 || last > 0xffffff) return [127, 0, 0, 1];
      return [nums[0], (last >>> 16) & 255, (last >>> 8) & 255, last & 255];
    }
    if (nums[0] > 255 || nums[1] > 255 || last > 0xffff) return [127, 0, 0, 1];
    return [nums[0], nums[1], (last >>> 8) & 255, last & 255];
  }
  return null;
}

function expandIpv6Groups(rawBase) {
  let base = rawBase;
  const v4SuffixMatch = base.match(/^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  let tailGroups = null;
  if (v4SuffixMatch) {
    const octets = v4SuffixMatch[2].split(".").map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    tailGroups = [((octets[0] << 8) | octets[1]) >>> 0, ((octets[2] << 8) | octets[3]) >>> 0];
    base = `${v4SuffixMatch[1]}0:0`;
  }
  const halves = base.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const full = halves.length === 2 ? [...left, ...Array(missing).fill("0"), ...right] : left;
  if (full.length !== 8) return null;
  const groups = full.map((g) => Number.parseInt(g, 16));
  if (groups.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  if (tailGroups) {
    groups[6] = tailGroups[0];
    groups[7] = tailGroups[1];
  }
  return groups;
}

/**
 * Return true when an IP string or obfuscated numeric host resolves to a private,
 * loopback, link-local, multicast, or otherwise reserved address range.
 */
export function isPrivateOrReservedIp(rawIp) {
  if (typeof rawIp !== "string") return true;
  const ip = rawIp.trim().replace(/\.$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  if (!ip || ip.endsWith(".")) return true;
  const ver = isIP(ip);
  if (ver === 4) return isPrivateIpv4Octets(...ip.split(".").map(Number));
  if (ver === 6) {
    const groups = expandIpv6Groups(ip.split("%")[0]);
    if (!groups) return true;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true;
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      return isPrivateIpv4Octets((g6 >>> 8) & 255, g6 & 255, (g7 >>> 8) & 255, g7 & 255);
    }
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) return true;
    if (g0 === 0x0064 && g1 === 0xff9b && ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 0x0001)) return true;
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
    if ((g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0 || (g0 & 0xff00) === 0xff00) return true;
    if ((g0 & 0xe000) !== 0x2000) return true;
    if (g0 === 0x2001 && (g1 & 0xfe00) === 0) return true;
    if (g0 === 0x2001 && g1 === 0x0db8) return true;
    if (g0 === 0x2002) return true;
    return g0 === 0x3fff && (g1 & 0xf000) === 0;
  }
  if (/^0\d+$/.test(ip)) return true;
  const allNumericDotted = isAllNumericDottedHost(ip);
  if (allNumericDotted && ip.split(".").some((p) => /^0\d+$/.test(p))) return true;
  const obf = parseObfuscatedIpv4(ip);
  if (obf) return isPrivateIpv4Octets(...obf);
  return allNumericDotted;
}

/**
 * Validate a remote HTTP(S) media URL against SSRF targets and resolved DNS addresses.
 */
export async function validateRemoteUrl(rawUrl, { lookupFn = dnsLookup } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch (err) {
    throw new Error(`Invalid media URL "${rawUrl}": ${err.message}`, { cause: err });
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported media protocol "${parsed.protocol}" in "${rawUrl}".`);
  }
  const unbracketed = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!unbracketed || isPrivateOrReservedIp(unbracketed)) {
    throw new Error(`Refusing to fetch loopback or private-network media host "${parsed.hostname}".`);
  }
  const bareHost = unbracketed.replace(/\.$/, "");
  if (!bareHost || BLOCKED_HOSTNAMES.test(bareHost)) {
    throw new Error(`Refusing to fetch loopback or private-network media host "${parsed.hostname}".`);
  }
  if (isIP(bareHost) === 0 && !parseObfuscatedIpv4(bareHost)) {
    const records = await lookupFn(bareHost, { all: true, verbatim: true });
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error(`DNS resolution returned no addresses for media host "${parsed.hostname}".`);
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new Error(`Refusing media host "${parsed.hostname}" resolving to private/reserved address "${rec.address}".`);
      }
    }
  }
  return parsed;
}
