/**
 * lib/security/local-only.ts — "is this request really from this computer's
 * own Wavesmith page?"
 *
 * Wavesmith listens on 127.0.0.1 only, but a browser on the same machine will
 * happily send requests there on behalf of ANY website the user has open.
 * Two attacks follow from that, and this module closes both:
 *
 *   1. Cross-site requests — a web page posts to http://127.0.0.1:3000/api/…
 *      to queue jobs, change settings or delete songs. Browsers attach an
 *      Origin header to such requests; we require it to match our own address.
 *   2. DNS rebinding — a hostile domain is pointed at 127.0.0.1 so the
 *      browser treats our API as "same origin" with the attacker's page. The
 *      Host header then carries the attacker's name, so we accept loopback
 *      names only.
 *
 * Pure function (no Next imports) so it is unit-tested directly; proxy.ts
 * applies it to every request.
 */

export interface LocalRequestFacts {
  method: string;
  /** Path of the request, e.g. "/api/songs". */
  pathname: string;
  host: string | null;
  origin: string | null;
  /** Fetch metadata header set by browsers: same-origin | same-site | cross-site | none. */
  secFetchSite: string | null;
}

export type LocalRequestVerdict = { ok: true } | { ok: false; reason: string };

const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** "127.0.0.1:3000" → "127.0.0.1"; "[::1]:3000" → "[::1]". */
function hostName(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    return end === -1 ? h : h.slice(0, end + 1);
  }
  const colon = h.lastIndexOf(":");
  return colon === -1 ? h : h.slice(0, colon);
}

export function isLoopbackHost(host: string | null): boolean {
  if (!host) return false;
  return LOOPBACK_NAMES.has(hostName(host));
}

export function checkLocalRequest(facts: LocalRequestFacts): LocalRequestVerdict {
  if (!isLoopbackHost(facts.host)) {
    return { ok: false, reason: "Wavesmith only answers on this computer's own address." };
  }
  // Pages are harmless to load; the rules below protect the API.
  if (!facts.pathname.startsWith("/api/") && facts.pathname !== "/api") return { ok: true };

  if (facts.origin !== null) {
    let originHost: string | null = null;
    try {
      originHost = new URL(facts.origin).host.toLowerCase();
    } catch {
      originHost = null; // "null" (sandboxed page, file://) or malformed
    }
    if (originHost === null || originHost !== (facts.host ?? "").trim().toLowerCase()) {
      return { ok: false, reason: "Request came from another site." };
    }
    return { ok: true };
  }

  // No Origin header: same-origin GETs, command-line tools and the app's own
  // server-side calls. A browser that says the request is cross-site is
  // believed; everything else has no way to be a third-party page.
  if (facts.secFetchSite === "cross-site") {
    return { ok: false, reason: "Request came from another site." };
  }
  return { ok: true };
}
