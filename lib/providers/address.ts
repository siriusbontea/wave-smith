/**
 * lib/providers/address.ts — which custom addresses Wavesmith will call.
 *
 * The app's server makes this request, so the address must not become a way to
 * reach things that trust this computer.
 *  - Plain http is for this computer only (127.0.0.1, localhost, ::1). That
 *    covers LM Studio, llama.cpp and similar, and it means a name on the
 *    internet cannot be pointed at a local port: such a name needs https, and
 *    Wavesmith's own ports do not speak it.
 *  - Anywhere else needs https, so a key is never sent in the clear.
 *  - The music engine, the phone door and Wavesmith itself are refused.
 * Redirects are refused where the request is made (lib/providers/client.ts).
 */
import { env } from "@/lib/env";
import { appListenPort, phoneListenPort } from "@/lib/phone/gateway";
import { isLoopbackHost, normalizeIp } from "@/lib/phone/loopback";

/** IPv4 written inside IPv6 (::ffff:a9fe:a9fe, 64:ff9b::a9fe:a9fe) as plain IPv4, so no refused range has a second spelling. */
function plainHost(hostname: string): string {
  const inside = /^(?:::|::ffff:|::ffff:0:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(
    hostname.startsWith("[") ? hostname.slice(1, -1) : "",
  );
  if (!inside) return normalizeIp(hostname);
  const [high, low] = [parseInt(inside[1]!, 16), parseInt(inside[2]!, 16)];
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

export type AddressCheck = { ok: true; url: string } | { ok: false; reason: string };

function portOf(url: URL): number {
  return Number(url.port || (url.protocol === "https:" ? 443 : 80));
}

function wavesmithPorts(): Set<number> {
  const ports = new Set([8001, 8787, portOf(new URL(env.ENGINE_URL)), appListenPort()]);
  try {
    ports.add(phoneListenPort());
  } catch {
    // An invalid PHONE_PORT means there is no phone door to protect.
  }
  return ports;
}

/** `appPort` is the port this request came in on, when the caller knows it. */
export function checkServiceAddress(raw: string, appPort?: number): AddressCheck {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "That is not a web address. It should look like https://example.com/v1." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "The address has to start with https:// or http://." };
  }
  if (url.username || url.password || url.search || url.hash) {
    return {
      ok: false,
      reason: "Enter the address without a password, a ? or a #. The key has its own box.",
    };
  }
  const host = plainHost(url.hostname);
  if (/^0\.\d+\.\d+\.\d+$/.test(host) || host === "::" || host.startsWith("169.254.") || /^fe[89ab][0-9a-f]:/.test(host)) {
    return { ok: false, reason: "That address is reserved and is not a lyric service." };
  }
  if (isLoopbackHost(host) || /^127\.\d+\.\d+\.\d+$/.test(host)) {
    const port = portOf(url);
    if (port === appPort || wavesmithPorts().has(port)) {
      return { ok: false, reason: `Port ${port} belongs to Wavesmith itself. Use the port of your own server.` };
    }
  }
  // The usual spellings only: the rarer ones are not needed to reach a local server.
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    return {
      ok: false,
      reason:
        "Use https:// for a server that is not on this computer. With plain http://, others on the network could read your key and your words.",
    };
  }
  // People often paste the full endpoint from a server's own page.
  const path = url.pathname.replace(/\/+$/, "").replace(/\/chat\/completions$/, "").replace(/\/+$/, "");
  return { ok: true, url: `${url.origin}${path}` };
}
