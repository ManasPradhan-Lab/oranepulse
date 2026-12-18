import type { NextConfig } from "next";

// "standalone" builds a small self-contained server for the Docker image (Mac now, Oracle Cloud later).
// Uploads (plan workbooks, vault documents, FRD PDFs) go through server actions: allow up to 50 MB (MAX_UPLOAD_BYTES in src/lib/storage.ts).
const nextConfig: NextConfig = {
  output: "standalone",
  experimental: { serverActions: { bodySizeLimit: "50mb" }, proxyClientMaxBodySize: "50mb" },
};

export default nextConfig;
