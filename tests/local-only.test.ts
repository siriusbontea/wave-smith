/**
 * tests/local-only.test.ts — the request guard that keeps other websites (and
 * rebinding domains) away from the local API.
 */
import { describe, expect, it } from "vitest";
import { checkLocalRequest, isLoopbackHost } from "@/lib/security/local-only";

const base = {
  method: "POST",
  pathname: "/api/generate",
  host: "127.0.0.1:3000",
  origin: null as string | null,
  secFetchSite: null as string | null,
};

describe("isLoopbackHost", () => {
  it("accepts the loopback names with or without a port", () => {
    for (const h of ["127.0.0.1", "127.0.0.1:3000", "localhost:3170", "LOCALHOST", "[::1]:3000", "[::1]"]) {
      expect(isLoopbackHost(h)).toBe(true);
    }
  });
  it("rejects everything else, including look-alikes", () => {
    for (const h of ["evil.example", "127.0.0.1.evil.example", "localhost.evil.example:3000", "192.168.1.20:3000", "", null]) {
      expect(isLoopbackHost(h)).toBe(false);
    }
  });
});

describe("checkLocalRequest", () => {
  it("allows the app's own page calling its own API", () => {
    expect(checkLocalRequest({ ...base, origin: "http://127.0.0.1:3000", secFetchSite: "same-origin" }).ok).toBe(true);
  });
  it("allows requests with no Origin (same-origin GET, curl, scripts)", () => {
    expect(checkLocalRequest({ ...base, method: "GET", pathname: "/api/songs" }).ok).toBe(true);
    expect(checkLocalRequest({ ...base }).ok).toBe(true);
  });
  it("blocks another website posting to the API", () => {
    const v = checkLocalRequest({ ...base, origin: "https://evil.example", secFetchSite: "cross-site" });
    expect(v.ok).toBe(false);
  });
  it("blocks another local server on a different port", () => {
    expect(checkLocalRequest({ ...base, origin: "http://127.0.0.1:5173" }).ok).toBe(false);
    expect(checkLocalRequest({ ...base, origin: "http://localhost:3000" }).ok).toBe(false);
  });
  it("blocks a sandboxed or file:// page (Origin: null)", () => {
    expect(checkLocalRequest({ ...base, origin: "null" }).ok).toBe(false);
  });
  it("blocks cross-site requests that carry no Origin", () => {
    expect(checkLocalRequest({ ...base, method: "GET", pathname: "/api/library/export", secFetchSite: "cross-site" }).ok).toBe(false);
  });
  it("blocks a rebinding domain even when Origin matches it", () => {
    const v = checkLocalRequest({ ...base, host: "evil.example:3000", origin: "http://evil.example:3000" });
    expect(v.ok).toBe(false);
  });
  it("lets pages load from a cross-site link but still requires a loopback host", () => {
    expect(checkLocalRequest({ ...base, method: "GET", pathname: "/library", secFetchSite: "cross-site" }).ok).toBe(true);
    expect(checkLocalRequest({ ...base, method: "GET", pathname: "/library", host: "evil.example" }).ok).toBe(false);
  });
});
