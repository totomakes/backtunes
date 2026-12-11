import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Opening the dev server on this address too gives a second, separate guest for testing.
  allowedDevOrigins: ["127.0.0.1"],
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
