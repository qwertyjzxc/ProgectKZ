import type { NextConfig } from "next";
import bundleAnalyzer from "@next/bundle-analyzer";

const withAnalyzer = bundleAnalyzer({ enabled: process.env.ANALYZE === "true" });

const nextConfig: NextConfig = {
  // Перф: tree-shake иконок lucide-react — в бандл едет только используемое
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  // Фото объектов лежат в Supabase Storage — next/image отдаёт ресайз + WebP
  images: {
    unoptimized: process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:54381",
    remotePatterns: [{ protocol: "https", hostname: "*.supabase.co" }],
  },
};

export default withAnalyzer(nextConfig);
