import type { MetadataRoute } from "next";

// Icons come from mobile/scripts/make-icons.mjs (same bus + phone glyph as the native app).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Pasaje — paga tu pasaje",
    short_name: "Pasaje",
    description: "Pasajes en Solana: compra tu plan, paga con un toque y el chofer lo ve al instante.",
    start_url: "/",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#000000",
    lang: "es-VE",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
