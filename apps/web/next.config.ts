import path from "node:path";
import type { NextConfig } from "next";

const coreApiUrl =
  process.env.CORE_API_URL ??
  (process.env.NODE_ENV === "production" ? undefined : "http://localhost:3001");

if (!coreApiUrl) {
  throw new Error("CORE_API_URL must be set to the deployed core API origin for production builds.");
}

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.join(__dirname, "../.."),
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${coreApiUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
