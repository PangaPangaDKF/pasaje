import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Pasaje — paga tu pasaje",
    short_name: "Pasaje",
    description: "Pasajes en Solana: compra tu plan, paga con un toque y el chofer lo ve al instante.",
    start_url: "/",
    display: "standalone",
    background_color: "#0b1f17",
    theme_color: "#0b1f17",
    lang: "es-VE",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
