import net from 'node:net';
import { lookup } from 'node:dns/promises';

export class InvalidUrlError extends Error {}
export class SsrfBlockedError extends Error {}

function parseIpv4(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return octets as [number, number, number, number];
}

function isBlockedIpv4([a, b]: [number, number, number, number]): boolean {
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function parseIpv6Words(rawIp: string): number[] | null {
  const ip = rawIp.split('%')[0].toLowerCase();
  if (!ip) return null;

  let normalized = ip;
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.includes('.')) {
    const v4 = parseIpv4(normalized.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (segment: string): number[] | null => {
    if (!segment) return [];
    const parts = segment.split(':');
    const out: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
      out.push(Number.parseInt(p, 16));
    }
    return out;
  };

  if (halves.length === 2) {
    const left = parseGroups(halves[0]);
    const right = parseGroups(halves[1]);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return [...left, ...new Array<number>(missing).fill(0), ...right];
  }

  const all = parseGroups(normalized);
  return all && all.length === 8 ? all : null;
}

function isBlockedIpv6(rawIp: string): boolean {
  const words = parseIpv6Words(rawIp);
  if (!words) return true;

  const isAllZero = words.every((w) => w === 0);
  if (isAllZero) return true; // ::/128 unspecified

  const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
  if (isLoopback) return true; // ::1/128 loopback

  // IPv4-mapped (::ffff:0:0/96) or IPv4-compatible (::/96)
  const isV4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
  const isV4Compatible = words.slice(0, 6).every((w) => w === 0);
  if (isV4Mapped || isV4Compatible) {
    const v4: [number, number, number, number] = [
      words[6] >> 8,
      words[6] & 0xff,
      words[7] >> 8,
      words[7] & 0xff,
    ];
    return isBlockedIpv4(v4);
  }

  if ((words[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((words[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((words[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

function isBlockedIp(ip: string): boolean {
  const clean = ip.split('%')[0];
  const v4 = parseIpv4(clean);
  if (v4) return isBlockedIpv4(v4);
  if (net.isIPv6(clean)) return isBlockedIpv6(clean);
  return true;
}

/**
 * Validates that a URL targets a public HTTP(S) host and does not resolve to
 * loopback, private, link-local, CGNAT, or reserved IP ranges.
 */
export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new InvalidUrlError('Invalid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new InvalidUrlError('Unsupported URL protocol');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    throw new InvalidUrlError('Missing hostname');
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new SsrfBlockedError('Blocked internal hostname');
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      throw new SsrfBlockedError('Blocked IP address');
    }
    return parsed;
  }

  const records = await lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('DNS resolution returned no records');
  }
  for (const record of records) {
    if (isBlockedIp(record.address)) {
      throw new SsrfBlockedError('Blocked resolved IP address');
    }
  }

  return parsed;
}

/**
 * Performs an HTTP fetch while manually validating the initial target and each
 * redirect hop against `assertSafePublicUrl` and an optional host validator.
 */
export async function fetchWithSafeRedirectsDetailed(
  rawUrl: string,
  init: RequestInit = {},
  maxRedirects = 3,
  validateParsed?: (url: URL) => void | Promise<void>
): Promise<{ response: globalThis.Response; finalUrl: URL }> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const safeUrl = await assertSafePublicUrl(currentUrl);
    if (validateParsed) {
      await validateParsed(safeUrl);
    }

    const response = await fetch(safeUrl.toString(), { ...init, redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location) {
        return { response, finalUrl: safeUrl };
      }
      if (hop === maxRedirects) {
        throw new Error('Too many redirects');
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    return { response, finalUrl: safeUrl };
  }
  throw new Error('Too many redirects');
}

/**
 * Convenience wrapper returning only the final Response after safe redirect hops.
 */
export async function fetchWithSafeRedirects(
  rawUrl: string,
  init?: RequestInit,
  maxRedirects = 3,
  validateParsed?: (url: URL) => void | Promise<void>
): Promise<globalThis.Response> {
  const { response } = await fetchWithSafeRedirectsDetailed(rawUrl, init, maxRedirects, validateParsed);
  return response;
}
