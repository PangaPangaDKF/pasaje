import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The camera and notifications need a secure context on phones: serve over HTTPS (or localhost) in the demo.
  async headers() {
    return [{ source: "/sw.js", headers: [{ key: "Service-Worker-Allowed", value: "/" }, { key: "Cache-Control", value: "no-cache" }] }];
  },
};

export default nextConfig;
