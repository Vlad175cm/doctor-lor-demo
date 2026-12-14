import type { NextConfig } from "next";

const extraDevOrigins =
  process.env.DEV_ALLOWED_ORIGINS?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean) ?? [];

const nextConfig: NextConfig = {
  // Allows an isolated build/dev output for parallel E2E runs; normal
  // development and builds keep using `.next`.
  distDir: process.env.NEXT_DIST_DIR?.trim() || ".next",
  poweredByHeader: false,
  images: {
    qualities: [75, 95],
  },
  // Next dev blocks client assets/HMR from origins not listed here. Add the
  // current LAN IP so the site works from a phone on the same Wi-Fi. For a
  // different network, set DEV_ALLOWED_ORIGINS=192.168.x.x.
  allowedDevOrigins: ["localhost", "127.0.0.1", "192.168.0.198", ...extraDevOrigins],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
