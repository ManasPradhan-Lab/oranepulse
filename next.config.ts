import type { NextConfig } from "next";

// "standalone" builds a small self-contained server for the Docker image (Mac now, Oracle Cloud later).
// Plan imports upload whole workbooks (the EEP plan is about 1.3 MB; allow up to 25 MB).
const nextConfig: NextConfig = {
  output: "standalone",
  experimental: {
    serverActions: { bodySizeLimit: "26mb" },
    proxyClientMaxBodySize: "26mb",
  },
};

export default nextConfig;
