import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The round dev-mode badge sits on top of the hero; errors still surface without it.
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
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
