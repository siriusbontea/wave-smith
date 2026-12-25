import type { NextConfig } from "next";
import { PHONE_DEV_ORIGINS } from "./lib/phone/dev-origins";
import { installPeerStamp } from "./lib/phone/peer-stamp";

// Before the HTTP server listens. The gateway secret is minted in instrumentation,
// which can use the filesystem; this file stays free of fs so the server trace
// does not follow the whole project.
installPeerStamp();

// Next.js reports usage to its makers unless told not to. Wavesmith promises no telemetry. It reads
// this after this file. scripts/use-node.sh and scripts/install.sh say it too: the outer process of
// "next dev" never loads this file, and reports when it ends.
process.env.NEXT_TELEMETRY_DISABLED = "1";

const nextConfig: NextConfig = {
  // better-sqlite3 is a native addon — must stay external to the server bundle.
  serverExternalPackages: ["better-sqlite3"],
  // Dev assets (/_next, including the websocket) are blocked cross-origin unless named.
  allowedDevOrigins: [...PHONE_DEV_ORIGINS],
};

export default nextConfig;
