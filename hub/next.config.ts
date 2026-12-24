import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg"],
  outputFileTracingIncludes: { "/api/connector-download": ["./connector/*.*"] },
  experimental: { serverActions: { bodySizeLimit: "15mb" } },
};

export default nextConfig;
