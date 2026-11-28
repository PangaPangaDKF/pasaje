import type { NextConfig } from "next";

// Same-origin proxy to the local services (scripts/demo-up.sh builds with NEXT_PUBLIC_PASAJE_API=/psj/api, ...): the
// phone then needs ONE URL (the web, or its tunnel) and never talks to localhost ports directly.
const ORIGIN = {
  api: process.env.PASAJE_API_ORIGIN || "http://127.0.0.1:8790",
  notifier: process.env.PASAJE_NOTIFIER_ORIGIN || "http://127.0.0.1:8791",
  soporte: process.env.PASAJE_SOPORTE_ORIGIN || "http://127.0.0.1:8793",
  faucet: process.env.PASAJE_FAUCET_ORIGIN || "http://127.0.0.1:8794",
};

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // the driver's live cards are SSE through the proxy: no gzip buffering, and no 30 s proxy timeout on the stream
  compress: false,
  experimental: { proxyTimeout: 24 * 3600 * 1000 },
  async rewrites() {
    return Object.entries(ORIGIN).map(([k, origin]) => ({ source: `/psj/${k}/:path*`, destination: `${origin}/:path*` }));
  },
  // The camera and notifications need a secure context on phones: serve over HTTPS (or localhost) in the demo.
  async headers() {
    return [{ source: "/sw.js", headers: [{ key: "Service-Worker-Allowed", value: "/" }, { key: "Cache-Control", value: "no-cache" }] }];
  },
};

export default nextConfig;
